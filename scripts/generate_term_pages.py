#!/usr/bin/env python3
"""
Builds every HTML page of the site from src/templates/ and data/terms.json:

  index.html            Home
  browse/index.html     the full list (rendered in the browser by js/app.js)
  saved/index.html      saved terms
  about/index.html      about
  play/index.html       the Play hub, with redacted/, study/ and pitch/ below it
  404.html              not found / offline fallback
  term/<slug>/index.html one full page per term, readable without JavaScript
  sitemap.xml, robots.txt

The shared <head>, header, footer and dialogs come from one place (src/templates/),
so they cannot drift between pages. Run scripts/build-puzzles.mjs first (npm run build
does): the Home and Play pages read the puzzle count from data/puzzles.json.

Static output only: GitHub Pages serves whatever is committed, so re-run this after
changing data/terms.json or any template, and commit the result. If a template or this
script introduces a new class name, also rebuild the stylesheet.

Usage:
    python3 scripts/generate_term_pages.py        (or: npm run build:pages)
    npm run build                                 (pages, then CSS)
"""
import json
import re
import shutil
import unicodedata
from html import escape
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
TERMS_JSON = ROOT / "data" / "terms.json"
PUZZLES_JSON = ROOT / "data" / "puzzles.json"
TEMPLATES = ROOT / "src" / "templates"
OUTPUT_DIR = ROOT / "term"

# Update this if the deployed domain ends up different from what's in the README's
# deploy instructions: OG/canonical URLs must be absolute.
BASE_URL = "https://rxplained.com"

# 210 so the 205-character "2253 Submission" playful line reaches the meta tags whole.
MAX_DESCRIPTION_LENGTH = 210

# Old slug -> current term name. When a term is renamed or replaced after its static page has
# already been deployed (and possibly shared), list the retired slug here so term/<old-slug>/
# keeps existing and redirects to the replacement. This has to live in the generator because
# main() wipes term/ on every run. Legacy slugs are deliberately left out of the sitemap.
LEGACY_REDIRECTS = {
    "adc-antibody-drug-conjugate": "ADC (Which One? Antibody-Drug Conjugate vs. Art Directors Club vs. Apparent Diffusion Coefficient)",
    "generic": "Generic Drug / Generic Equivalent",
    "sample": "Drug Sample / Sampling",
}

CATEGORIES = [
    ("Doctor Speak", "🩺"),
    ("Money Talk", "💰"),
    ("Legal Says", "⚖️"),
    ("Behind the Ad", "🎬"),
    ("Ask Your Doctor", "📺"),
]

# "Popular searches" chips on Home: (label, exact term name). The build fails if a name disappears.
POPULAR = [
    ("Fair Balance", "Fair Balance"),
    ("2253 Submission", "2253 Submission"),
    ("Boxed Warning", "Boxed Warning"),
    ("MLR", "MLR (Medical-Legal Review)"),
    ("Reminder Ad", "Reminder Ad"),
]


def slugify(s: str) -> str:
    # Must exactly match js/app.js's slugify() (same regex semantics) so that generated
    # page URLs line up with the slugs the app itself produces and expects.
    s = s.lower()
    s = re.sub(r"[^a-z0-9]+", "-", s)
    s = re.sub(r"(^-|-$)", "", s)
    return s


def sort_key(name: str):
    """Approximates JavaScript's localeCompare() for these names: punctuation and spaces
    sort before digits, digits before letters, and case and accents only break ties."""
    primary = []
    for ch in unicodedata.normalize("NFD", name):
        if unicodedata.combining(ch):
            continue
        group = 2 if ch.isalpha() else 1 if ch.isdigit() else 0
        primary.append((group, PUNCT_ORDER.get(ch, ord(ch)) if group == 0 else ord(ch.lower()[0])))
    return (primary, name.swapcase())


# ICU root-collation order of the punctuation that appears in term names.
PUNCT_ORDER = {c: i for i, c in enumerate(" _-—,;:!?.'\"()[]@*/\\&#%+<=>|~$")}


def truncate(text: str, max_len: int) -> str:
    if len(text) <= max_len:
        return text
    return text[: max_len - 1].rsplit(" ", 1)[0] + "…"


def format_term_html(term: str) -> str:
    """Mirror of formatTermHTML() in js/app.js: a leading quoted phrase renders in italics."""
    match = re.match(r'^"([^"]+)"(.*)$', term)
    if not match:
        return escape(term)
    return f"<em>{escape(match.group(1))}</em>{escape(match.group(2))}"


def template(name: str) -> str:
    return (TEMPLATES / f"{name}.html").read_text(encoding="utf-8")


def fill(text: str, values: dict) -> str:
    """Replaces {{name}} placeholders in one pass, so inserted text is never re-expanded."""
    def sub(match):
        key = match.group(1)
        if key not in values:
            raise SystemExit(f"Template placeholder {{{{{key}}}}} has no value")
        return str(values[key])
    return re.sub(r"\{\{(\w+)\}\}", sub, text)


def search_form(base, ident, variant, landmark, placeholder):
    return fill(template("search"), {"base": base, "id": ident, "variant": variant,
                                     "landmark": landmark, "placeholder": placeholder})


def lens(label_id):
    return fill(template("lens"), {"label_id": label_id})


SEARCH_TOGGLE = ('<button id="search-toggle" type="button" class="btn search-toggle" aria-expanded="false" '
                 'aria-controls="header-search-form" aria-label="Search">'
                 '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" '
                 'stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg></button>')


def render_page(*, page, base, title, description, canonical, content, nav=None,
                head_extra="", og_description=None, og_image=None, large_card=False,
                core=False, script=None):
    current = ' aria-current="page"'
    # The Play link is "page" on the hub and "true" on the games under it.
    nav_play = current if nav == "play" else ' aria-current="true"' if nav == "play-sub" else ""
    header = fill(template("header"), {
        "base": base,
        "header_search": search_form(base, "header-search", "search-header", "Site search", "Search a term"),
        "nav_browse": current if nav == "browse" else "",
        "nav_saved": current if nav == "saved" else "",
        "nav_play": nav_play,
        "nav_study": current if page == "study" else "",
        # Redacted only: on phones the search row folds behind a button, so the board starts higher.
        "search_toggle": "\n    " + SEARCH_TOGGLE if page == "redacted" else "",
    })
    large = large_card
    return fill(template("layout"), {
        "base": base,
        "page": page,
        "title": escape(title),
        "description": escape(description),
        "canonical": escape(canonical),
        "head_extra": head_extra or f'<link rel="canonical" href="{escape(canonical)}">',
        "og_description": escape(og_description or description),
        "og_image": og_image or f"{BASE_URL}/images/og-image.png",
        "og_image_size": ('<meta property="og:image:width" content="1200">\n'
                          '<meta property="og:image:height" content="630">') if large else "",
        "twitter_card": "summary_large_image" if large else "summary",
        "header": header,
        "lens_dock": lens("lens-label-dock"),
        "content": content,
        "core_script": f'<script defer src="{base}js/play-core.js"></script>\n' if core else "",
        "page_script": f'\n<script defer src="{base}js/{script}"></script>' if script else "",
        "footer": fill(template("footer"), {"base": base}),
        "overlays": template("overlays"),
    })


def related_terms(term, terms, count=3):
    """Same rule as getRelatedTerms() in js/app.js: the next terms alphabetically in the category."""
    same = sorted((t for t in terms if t["category"] == term["category"] and t is not term),
                  key=lambda t: sort_key(t["term"]))
    if not same:
        return []
    mine = sort_key(term["term"])
    start = next((i for i, t in enumerate(same) if sort_key(t["term"]) > mine), 0)
    return [same[(start + i) % len(same)] for i in range(min(count, len(same)))]


def snippet(term, limit=150):
    return (f'<span class="s-p">{escape(truncate(term["playful"], limit))}</span>'
            f'<span class="s-r">{escape(truncate(term["real"], limit))}</span>')


def build_term_page(term, terms):
    slug = slugify(term["term"])
    cards = "".join(
        f'<article class="card"><span class="tag">{escape(r["category"])}</span>'
        f'<h3><a class="stretch" href="../{slugify(r["term"])}/">{format_term_html(r["term"])}</a></h3>'
        f'<p>{snippet(r)}</p></article>'
        for r in related_terms(term, terms)
    )
    content = fill(template("term"), {
        "category": escape(term["category"]),
        "category_query": quote(term["category"]),
        "term_text": escape(term["term"]),
        "term_html": format_term_html(term["term"]),
        "playful": escape(term["playful"]),
        "real": escape(term["real"]),
        "slug": slug,
        "lens_page": lens("lens-label-page"),
        "related": cards,
    })
    return render_page(
        page="term", base="../../", title=f"{term['term']} — RxPlained",
        description=truncate(term["playful"], MAX_DESCRIPTION_LENGTH),
        canonical=f"{BASE_URL}/term/{slug}/", content=content,
        og_image=f"{BASE_URL}/icons/icon-512.png",
    )


# Redirect shim for retired slugs. Deliberately tiny, with no stylesheet or script files.
REDIRECT_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{title}</title>
<meta name="description" content="{description}">
<link rel="canonical" href="{canonical}">
<meta http-equiv="refresh" content="0; url={target}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="{base_url}/icons/icon-512.png">
<script>location.replace({target_js});</script>
</head>
<body>
  <p>Redirecting to <a href="{target}">{name}</a> on RxPlained…</p>
</body>
</html>
"""


def build_redirect(term):
    slug = slugify(term["term"])
    target = f"../{slug}/"
    return REDIRECT_TEMPLATE.format(
        title=escape(f"{term['term']} — RxPlained"),
        description=escape(truncate(term["playful"], MAX_DESCRIPTION_LENGTH)),
        canonical=escape(f"{BASE_URL}/term/{slug}/"),
        target=escape(target), target_js=json.dumps(target),
        base_url=BASE_URL, name=escape(term["term"]),
    )


def write(path: Path, text: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def letter_of(name: str) -> str:
    """Mirror of letterOf() in js/app.js: first letter or digit; digits group under "#"."""
    match = re.search(r"[A-Za-z0-9]", name)
    first = match.group(0).upper() if match else "#"
    return "#" if first.isdigit() else first


def browse_filters(terms):
    """The category pills and A to Z buttons are in the HTML so Browse doesn't shift when data arrives."""
    items = [("all", "All Terms", "⚡", len(terms))]
    items += [(c, c, icon, sum(1 for t in terms if t["category"] == c)) for c, icon in CATEGORIES]
    items.append(("saved", "Saved", "♥", 0))
    pills = "".join(
        f'<button type="button" class="pill" data-cat-id="{escape(ident)}" aria-pressed="{str(ident == "all").lower()}">'
        f'<span aria-hidden="true">{icon}</span><span>{escape(label)}</span><span class="pill-count">{n}</span></button>'
        for ident, label, icon, n in items
    )
    number_label = ' aria-label="Terms starting with a number"'
    letters = "".join(
        f'<button type="button" data-letter="{l}" aria-pressed="false"{number_label if l == "#" else ""}>{l}</button>'
        for l in sorted({letter_of(t["term"]) for t in terms})
    )
    return {"pills": pills, "letters": letters}


def build_static_pages(terms):
    count = len(terms)
    by_name = {t["term"]: t for t in terms}

    chips = []
    for label, name in POPULAR:
        if name not in by_name:
            raise SystemExit(f"Popular chip '{label}' points to '{name}', which is not in terms.json.")
        chips.append(f'<a class="chip" href="term/{slugify(name)}/">{escape(label)}</a>')

    shelves = []
    for category, icon in CATEGORIES:
        n = sum(1 for t in terms if t["category"] == category)
        shelves.append(
            f'<article class="card shelf card-tint"><div><span class="mono-label"><span aria-hidden="true">{icon} </span>Shelf</span>'
            f'<h3><a class="stretch" href="browse/?cat={quote(category)}">{escape(category)}</a></h3></div>'
            f'<p class="shelf-count">{n} <small>terms</small></p></article>'
        )

    puzzles = json.loads(PUZZLES_JSON.read_text(encoding="utf-8"))
    puzzle_values = {"puzzle_epoch": puzzles["epoch"], "puzzle_total": len(puzzles["puzzles"])}

    home_title = "RxPlained — The Pharma Advertising Dictionary"
    home = fill(template("home"), {
        "count": count,
        "hero_search": search_form("./", "hero-search", "search-hero", "Search terms", "Search ad terms"),
        "popular": "".join(chips),
        "lens_page": lens("lens-label-page"),
        "shelves": "\n      ".join(shelves),
        **puzzle_values,
    })
    write(ROOT / "index.html", render_page(
        page="home", base="./", title=home_title,
        description="RxPlained — the pharmaceutical advertising dictionary. Learn the jargon, decode the ads, one term at a time.",
        og_description=f"{count} real terms — decoded, demystified, occasionally roasted.",
        canonical=f"{BASE_URL}/", content=home, large_card=True, core=True))

    write(ROOT / "play" / "index.html", render_page(
        page="play", base="../", nav="play", title="Play — RxPlained",
        description="Short games that teach pharma advertising vocabulary: a daily puzzle, study cards and Pitch or Reality?",
        canonical=f"{BASE_URL}/play/", large_card=True, script="play.js", core=True,
        content=fill(template("play"), puzzle_values)))
    write(ROOT / "play" / "redacted" / "index.html", render_page(
        page="redacted", base="../../", nav="play-sub", title="Redacted — RxPlained",
        description="A pharma advertising term is blacked out. Read the clue and guess it in six tries. A new puzzle every day.",
        canonical=f"{BASE_URL}/play/redacted/", large_card=True, script="play.js", core=True,
        head_extra=f'<link rel="canonical" href="{BASE_URL}/play/redacted/">\n'
                   '<link rel="preload" href="../../data/puzzles.json" as="fetch" crossorigin>',
        content=template("redacted")))
    write(ROOT / "play" / "pitch" / "index.html", render_page(
        page="pitch", base="../../", nav="play-sub", title="Pitch or Reality? — RxPlained",
        description="Five lines a day from the pharma advertising dictionary. Is each one the playful take or the official definition?",
        canonical=f"{BASE_URL}/play/pitch/", large_card=True, script="play.js", core=True,
        content=template("pitch")))
    write(ROOT / "play" / "study" / "index.html", render_page(
        page="study", base="../../", nav="play-sub", title="Study cards — RxPlained",
        description="Flashcards for pharma advertising terms: recall first, reveal, then grade yourself.",
        canonical=f"{BASE_URL}/play/study/", large_card=True, content=template("study")))

    write(ROOT / "browse" / "index.html", render_page(
        page="browse", base="../", nav="browse", title="Browse all terms — RxPlained",
        description=f"Browse all {count} pharma advertising terms by category or first letter, each with a playful pitch and the official definition.",
        canonical=f"{BASE_URL}/browse/", large_card=True,
        content=fill(template("browse"), {"lens_page": lens("lens-label-page"), **browse_filters(terms)})))

    write(ROOT / "saved" / "index.html", render_page(
        page="saved", base="../", nav="saved", title="Saved terms — RxPlained",
        description="The pharma advertising terms you have saved on this device.",
        canonical=f"{BASE_URL}/saved/",
        head_extra=f'<meta name="robots" content="noindex">\n<link rel="canonical" href="{BASE_URL}/saved/">',
        content=fill(template("saved"), {"lens_page": lens("lens-label-page")}), large_card=True))

    write(ROOT / "about" / "index.html", render_page(
        page="about", base="../", title="About — RxPlained",
        description="What RxPlained is: a pharmaceutical advertising dictionary with a playful take and the official definition for every term.",
        canonical=f"{BASE_URL}/about/", large_card=True,
        content=fill(template("about"), {"count": count})))

    # GitHub Pages serves 404.html at any depth, so this page alone uses root-absolute URLs.
    write(ROOT / "404.html", render_page(
        page="notfound", base="/", title="Page not found — RxPlained",
        description="That page could not be opened. Search or browse the RxPlained dictionary.",
        canonical=f"{BASE_URL}/404.html", head_extra='<meta name="robots" content="noindex">',
        content=template("notfound"), large_card=True))


SITEMAP_TEMPLATE = """<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>{base_url}/</loc></url>
  <url><loc>{base_url}/browse/</loc></url>
  <url><loc>{base_url}/about/</loc></url>
  <url><loc>{base_url}/play/</loc></url>
  <url><loc>{base_url}/play/redacted/</loc></url>
  <url><loc>{base_url}/play/pitch/</loc></url>
  <url><loc>{base_url}/play/study/</loc></url>
{term_urls}</urlset>
"""

ROBOTS_TEMPLATE = """User-agent: *
Allow: /

Sitemap: {base_url}/sitemap.xml
"""


def write_sitemap(slugs):
    term_urls = "".join(
        f"  <url><loc>{escape(BASE_URL)}/term/{slug}/</loc></url>\n" for slug in slugs
    )
    content = SITEMAP_TEMPLATE.format(base_url=escape(BASE_URL), term_urls=term_urls)
    (ROOT / "sitemap.xml").write_text(content, encoding="utf-8")


def write_robots():
    (ROOT / "robots.txt").write_text(ROBOTS_TEMPLATE.format(base_url=BASE_URL), encoding="utf-8")


def main():
    with open(TERMS_JSON, encoding="utf-8") as f:
        terms = json.load(f)

    seen_slugs = {}
    for term in terms:
        slug = slugify(term["term"])
        if slug in seen_slugs:
            raise SystemExit(
                f"Slug collision: '{term['term']}' and '{seen_slugs[slug]}' both slugify to '{slug}'. "
                "Fix the duplicate before regenerating."
            )
        seen_slugs[slug] = term["term"]

    terms_by_name = {t["term"]: t for t in terms}
    for old_slug, current_name in LEGACY_REDIRECTS.items():
        if old_slug in seen_slugs:
            raise SystemExit(f"Legacy slug '{old_slug}' collides with a real term ('{seen_slugs[old_slug]}').")
        if current_name not in terms_by_name:
            raise SystemExit(f"Legacy redirect '{old_slug}' points to '{current_name}', which is not in terms.json.")

    build_static_pages(terms)

    if OUTPUT_DIR.exists():
        shutil.rmtree(OUTPUT_DIR)
    for term in terms:
        write(OUTPUT_DIR / slugify(term["term"]) / "index.html", build_term_page(term, terms))
    for old_slug, current_name in LEGACY_REDIRECTS.items():
        write(OUTPUT_DIR / old_slug / "index.html", build_redirect(terms_by_name[current_name]))

    write_sitemap(seen_slugs.keys())
    write_robots()

    print(
        f"Built Home, Browse, Saved, About, Play (4 pages), 404 and {len(terms)} term pages "
        f"(+{len(LEGACY_REDIRECTS)} legacy redirect), plus sitemap.xml and robots.txt"
    )


if __name__ == "__main__":
    main()
