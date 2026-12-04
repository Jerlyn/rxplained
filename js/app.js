(function () {
  'use strict';

  // Every page is generated from the same templates; these two attributes say where we are.
  const BASE = document.documentElement.dataset.base || './';   // path back to the site root
  const PAGE = document.documentElement.dataset.page || '';     // home | browse | saved | about | term | notfound | play | redacted | pitch | study

  const SAVED_KEY = 'rxplained:saved-terms';
  const STUDY_KEY = 'rxplained:study:v1';
  const LENS_KEY = 'rx_lens';
  const LENSES = ['pitch', 'both', 'reality'];
  const RESULT_LIMIT = 8;
  const SHARED_DECK_LIMIT = 50;
  const FORMSPREE_ENDPOINT = 'https://formspree.io/f/mvkpwkze';
  const GA_MEASUREMENT_ID = 'G-N4ED2WXE30';
  const CONSENT_KEY = 'rxplained:analytics-consent';

  // Loaded only after explicit consent (see initConsentBanner) — nothing analytics-related
  // touches the network or sets a cookie before that. The dataLayer/gtag stub is safe to
  // call before the real script finishes loading; calls just queue.
  let analyticsEnabled = false;
  function loadGoogleAnalytics() {
    if (analyticsEnabled) return;
    analyticsEnabled = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', GA_MEASUREMENT_ID);
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
    document.head.appendChild(script);
  }

  // No-ops silently if consent hasn't been granted — callers never need to check first.
  function trackEvent(name, params) {
    if (!analyticsEnabled || typeof window.gtag !== 'function') return;
    window.gtag('event', name, params || {});
  }

  const CATEGORIES = [
    { id: 'all', label: 'All Terms', icon: '⚡' },
    { id: 'Doctor Speak', label: 'Doctor Speak', icon: '🩺' },
    { id: 'Money Talk', label: 'Money Talk', icon: '💰' },
    { id: 'Legal Says', label: 'Legal Says', icon: '⚖️' },
    { id: 'Behind the Ad', label: 'Behind the Ad', icon: '🎬' },
    { id: 'Ask Your Doctor', label: 'Ask Your Doctor', icon: '📺' },
    { id: 'saved', label: 'Saved', icon: '♥' },
  ];

  const HEART_PATH = 'M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-1.293-6.364 4.5 4.5 0 00-6.364 0L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z';

  const MOBILE = window.matchMedia('(max-width: 640px)');
  const SHORT = window.matchMedia('(max-height: 500px)');
  const $ = (id) => document.getElementById(id);

  class RxPlainedApp {
    // The shell (header, search field, lens, dialogs) works as soon as the page parses.
    // Everything that needs the dictionary starts in setData(), once terms.json has loaded whole.
    constructor() {
      this.terms = null;
      this.savedSlugs = this.loadSaved();
      this.cmdHighlightIndex = -1;
      this.cmdMatches = [];
      this.lastFocusedEl = null;
      this.searchBoxes = [];
      this.heroGone = false;
      this.headHeight = 0;
      this.browse = { category: 'all', query: '', letter: '', sort: 'az', expanded: new Set() };

      this.studyStorageOk = true;
      this.studyState = null;
      this.studyOpen = false;          // true on /play/study/ once the deck is built
      this.studyDeckKind = 'unknown';
      this.sharedDeck = null;          // terms from a ?ids= link
      this.study = this.emptyStudySession();
      // Resolves once the dictionary has loaded: the Play games wait on it.
      this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject; });
      this.ready.catch(() => {});

      this.initDOM();
      this.initEvents();
      this.initLens();
      this.initSearch();
      this.initHeader();
      this.initFocusGuard();
      this.updateSavedBadge();
      this.focusHeadingOnNavigation();
      if (PAGE === 'home') this.renderDailyCard();
      if (PAGE === 'play' && new URLSearchParams(location.search).get('suggest') === 'scenario') this.openSubmitModal('scenario');
    }

    setData(terms) {
      this.terms = terms;
      this.fuse = new Fuse(this.terms, {
        keys: [
          { name: 'term', weight: 0.6 },
          { name: 'aliases', weight: 0.4 },
          { name: 'playful', weight: 0.2 },
          { name: 'real', weight: 0.2 },
        ],
        threshold: 0.25,
        ignoreLocation: true,
        includeMatches: true,                // searchTerms() needs to know which field matched
      });

      if (this.followHashLink()) return;   // leaving for the term page: nothing else to draw

      if (PAGE === 'home') this.initHome();
      else if (PAGE === 'browse') this.initBrowse();
      else if (PAGE === 'saved') this.initSaved();
      else if (PAGE === 'term') this.initTermPage();
      else if (PAGE === 'study') this.initStudyPage();
      this.searchBoxes.forEach((box) => { if (document.activeElement === box.input && box.input.value) box.render(); });
      window.addEventListener('hashchange', () => this.followHashLink());
      this.resolveReady();
    }

    // ---------- Utilities ----------
    slugify(str) {
      return str.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    }

    escapeHtml(str) {
      const div = document.createElement('div');
      div.textContent = str;
      return div.innerHTML;
    }

    // Some term names carry literal quote marks around a quoted phrase (e.g. "Results May Vary").
    // Render the quoted portion in italics instead, for a consistent look across terms that do and don't have them.
    formatTermHTML(term) {
      const match = term.match(/^"([^"]+)"(.*)$/);
      if (!match) return this.escapeHtml(term);
      return `<em>${this.escapeHtml(match[1])}</em>${this.escapeHtml(match[2])}`;
    }

    termUrl(t) {
      return `${BASE}term/${this.slugify(t.term)}/`;
    }

    // For a page showing data newer than its cached dictionary. cache: 'reload' tells the service
    // worker to ask the network first.
    async findInCurrentDictionary(slug) {
      const res = await fetch(`${BASE}data/terms.json`, { cache: 'reload' });
      const terms = await res.json();
      return terms.find((t) => this.slugify(t.term) === slug);
    }

    // Holds the new-version message back while something is under way.
    setBusy(key, on) { updates.setBusy(key, on); }

    findBySlug(slug) {
      return this.terms.find((t) => this.slugify(t.term) === slug);
    }

    dayOfYearIndex() {
      const now = new Date();
      const start = new Date(now.getFullYear(), 0, 0);
      const dayOfYear = Math.floor((now - start) / 86400000);
      return dayOfYear % this.terms.length;
    }

    prefersReducedMotion() {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    // ---------- Saved terms (localStorage) ----------
    loadSaved() {
      try {
        const raw = localStorage.getItem(SAVED_KEY);
        return new Set(raw ? JSON.parse(raw) : []);
      } catch (err) {
        return new Set();
      }
    }

    persistSaved() {
      try {
        localStorage.setItem(SAVED_KEY, JSON.stringify([...this.savedSlugs]));
      } catch (err) {
        // localStorage unavailable (e.g. private browsing quota) — saves won't persist, but app still works.
      }
    }

    isSaved(t) {
      return this.savedSlugs.has(this.slugify(t.term));
    }

    toggleSave(t) {
      const slug = this.slugify(t.term);
      const nowSaved = !this.savedSlugs.has(slug);
      if (nowSaved) {
        this.savedSlugs.add(slug);
        this.showToast(`❤️ Saved "${t.term}"`);
        this.fireConfetti({ particleCount: 30, spread: 60, origin: { y: 0.8 } });
        trackEvent('save_term', { term: t.term, category: t.category });
      } else {
        this.savedSlugs.delete(slug);
        this.showToast(`Removed "${t.term}" from saved`);
        trackEvent('unsave_term', { term: t.term, category: t.category });
      }
      this.persistSaved();
      this.updateSavedBadge();
      this.updateSaveButtonsUI(slug, nowSaved, t.term);
      if (PAGE === 'browse') {
        this.updatePills();
        if (this.browse.category === 'saved') this.rerenderKeepingPlace(slug, '#terms-container > li', '.row-btn', () => this.renderBrowse());
      } else if (PAGE === 'saved') {
        this.rerenderKeepingPlace(slug, '#saved-grid > article', '.save-btn', () => this.renderSaved());
      }
    }

    // Removing a term from a saved list takes its card (and the focused control) with it:
    // hand focus to the neighbour, or to the empty state, instead of dropping it on <body>.
    rerenderKeepingPlace(slug, itemSelector, controlSelector, render) {
      const items = Array.from(document.querySelectorAll(itemSelector));
      const at = items.findIndex((el) => el.dataset.slug === slug);
      const hadFocus = at !== -1 && items[at].contains(document.activeElement);
      render();
      if (!hadFocus) return;
      const left = document.querySelectorAll(itemSelector);
      const next = left[Math.min(at, left.length - 1)];
      const target = next ? next.querySelector(controlSelector)
        : document.querySelector(PAGE === 'saved' ? '#saved-empty a' : '#reset-filters-btn');
      if (target) target.focus();
    }

    updateSaveButtonsUI(slug, saved, termName) {
      document.querySelectorAll(`[data-save-slug="${CSS.escape(slug)}"]`).forEach((btn) => {
        btn.setAttribute('aria-pressed', String(saved));
        // Text buttons keep the constant name "Save" (aria-pressed carries the state);
        // icon-only buttons name the action and the term.
        if (!btn.hasAttribute('data-save-text') && btn.id !== 'wotd-bookmark-btn') {
          btn.setAttribute('aria-label', `${saved ? 'Remove' : 'Save'} ${termName}`);
        }
        const svg = btn.querySelector('svg');
        if (saved && !this.prefersReducedMotion()) {
          svg.classList.remove('animate-heart');
          void svg.getBoundingClientRect(); // restart animation
          svg.classList.add('animate-heart');
        }
      });
    }

    refreshSavedFromStorage() {
      this.savedSlugs = this.loadSaved();
      this.updateSavedBadge();
      if (!this.terms) return;
      document.querySelectorAll('[data-save-slug]').forEach((btn) => btn.setAttribute('aria-pressed', String(this.savedSlugs.has(btn.dataset.saveSlug))));
      if (PAGE === 'browse') { this.updatePills(); if (this.browse.category === 'saved') this.renderBrowse(); }
      if (PAGE === 'saved') this.renderSaved();
    }

    // ---------- Search ----------
    // A plain substring match on the term name (or a known alias, e.g. "eDetail" for
    // "Visual Aid") is a stronger, more predictable signal than fuzzy scoring — "KOL" should
    // always surface "KOL (Key Opinion Leader)" before anything fuzzily matched inside
    // unrelated definition text. Term-name matches rank above alias-only matches, but both
    // sit ahead of fuzzy results. Fuzzy search only runs as a fallback when nothing matches
    // a term name or alias at all, and even then a term matched by name outranks one matched by
    // alias, which outranks one matched only by its definitions.
    searchTerms(q) {
      const needle = q.toLowerCase();
      const direct = this.terms
        .map((t) => {
          const termIdx = t.term.toLowerCase().indexOf(needle);
          if (termIdx !== -1) {
            return { item: t, rank: 0, idx: termIdx, matchLength: t.term.length };
          }
          let bestIdx = -1;
          let bestLength = Infinity;
          for (const alias of t.aliases || []) {
            const idx = alias.toLowerCase().indexOf(needle);
            if (idx !== -1 && alias.length < bestLength) {
              bestIdx = idx;
              bestLength = alias.length;
            }
          }
          return bestIdx !== -1 ? { item: t, rank: 1, idx: bestIdx, matchLength: bestLength } : null;
        })
        .filter(Boolean);

      if (direct.length > 0) {
        return direct
          .sort((a, b) => {
            if (a.rank !== b.rank) return a.rank - b.rank;
            if (a.idx !== b.idx) return a.idx - b.idx;
            if (a.matchLength !== b.matchLength) return a.matchLength - b.matchLength;
            return a.item.term.localeCompare(b.item.term);
          })
          .map((r) => r.item);
      }
      const tier = (r) => (r.matches.some((m) => m.key === 'term') ? 0 : r.matches.some((m) => m.key === 'aliases') ? 1 : 2);
      return this.fuse.search(q)
        .map((r, order) => ({ item: r.item, tier: tier(r), order }))
        .sort((a, b) => a.tier - b.tier || a.order - b.order)
        .map((r) => r.item);
    }

    getFilteredTerms() {
      const { category, query, letter, sort } = this.browse;
      const trimmed = query.trim();
      let list = trimmed ? this.searchTerms(trimmed) : this.terms.slice();

      if (category === 'saved') list = list.filter((t) => this.isSaved(t));
      else if (category !== 'all') list = list.filter((t) => t.category === category);
      if (letter) list = list.filter((t) => this.letterOf(t) === letter);

      // Relevance ordering wins while actively searching; the sort control only
      // governs browsing order once there's no query to rank against.
      if (!trimmed) {
        if (sort === 'az') list.sort((a, b) => a.term.localeCompare(b.term));
        else if (sort === 'za') list.sort((a, b) => b.term.localeCompare(a.term));
        else if (sort === 'random') list.sort(() => 0.5 - Math.random());
      }
      return list;
    }

    // First letter for the A to Z filter: leading quotes are ignored, digits group under "#".
    letterOf(t) {
      const first = (t.term.match(/[A-Za-z0-9]/) || ['#'])[0].toUpperCase();
      return /[0-9]/.test(first) ? '#' : first;
    }

    // ---------- DOM refs ----------
    initDOM() {
      this.dom = {
        header: $('site-header'),
        lensbar: $('lensbar'),
        pageView: $('page-view'),
        savedCount: $('saved-count'),

        cmdModal: $('cmd-k-modal'),
        cmdInput: $('cmd-k-input'),
        cmdResults: $('cmd-k-results'),
        cmdBtn: $('cmd-k-btn'),

        submitModal: $('submit-modal'),
        closeSubmitBtn: $('close-submit-modal'),
        submitForm: $('submit-form'),
        scenarioForm: $('scenario-form'),

        backToTop: $('back-to-top'),
        toastContainer: $('toast-container'),

        studyView: $('study-view'),
        studyClose: $('study-close'),
        studyDeck: $('study-deck'),
        studyKnown: $('study-known'),
        studyLearning: $('study-learning'),
        studyProgress: $('study-progress'),
        studyProgressFill: $('study-progress-fill'),
        studyEmptyMsg: $('study-empty-msg'),
        studyLive: $('study-live'),
        studyCard: $('study-card'),
        studySwipeBadge: $('study-swipe-badge'),
        studyPosition: $('study-position'),
        studyCategory: $('study-category'),
        studyTerm: $('study-term'),
        studyFront: $('study-front'),
        studyReveal: $('study-reveal'),
        studyDefinition: $('study-definition'),
        studyPlayful: $('study-playful'),
        studyReal: $('study-real'),
        studyLearningBtn: $('study-learning-btn'),
        studyKnownBtn: $('study-known-btn'),
        studyUndo: $('study-undo'),
        studyEmpty: $('study-empty'),
        studyEmptyTitle: $('study-empty-title'),
        studyEmptyBack: $('study-empty-back'),
        studySummary: $('study-summary'),
        studySummaryTitle: $('study-summary-title'),
        studySumKnown: $('study-sum-known'),
        studySumLearning: $('study-sum-learning'),
        studyReviewLearning: $('study-review-learning'),
        studySummaryBack: $('study-summary-back'),
        studySummaryUndo: $('study-summary-undo'),
        studyNote: $('study-note'),
        studyNoteExtra: $('study-note-extra'),
        studyDeckNote: $('study-deck-note'),
      };
    }

    modalOpen() {
      return !this.dom.cmdModal.classList.contains('hidden') || !this.dom.submitModal.classList.contains('hidden');
    }

    // ---------- Global events ----------
    initEvents() {
      document.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          if (this.dom.submitModal.classList.contains('hidden')) this.openCmdModal();
        } else if (e.key === 'Escape') {
          if (!this.dom.cmdModal.classList.contains('hidden')) this.closeCmdModal();
          else if (!this.dom.submitModal.classList.contains('hidden')) this.closeSubmitModal();
          // Study is a page, not a dialog, so it is deliberately last in this chain: a real modal
          // open on top of it should eat Escape first.
          else if (document.body.classList.contains('search-open') && $('header-search-form').contains(document.activeElement)) this.setSearchOpen(false, true);
          else if (this.studyOpen) this.leaveStudy(`${BASE}play/`);
        } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const el = document.activeElement;
          const typing = el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable);
          if (typing || this.modalOpen()) return;
          e.preventDefault();
          this.focusSearch();
        }
      });

      this.dom.cmdBtn.addEventListener('click', () => this.openCmdModal());
      this.dom.cmdModal.addEventListener('click', (e) => { if (e.target === this.dom.cmdModal) this.closeCmdModal(); });
      this.dom.cmdModal.addEventListener('keydown', (e) => this.trapFocus(e, this.dom.cmdModal));
      this.dom.cmdInput.addEventListener('input', (e) => this.renderCmdResults(e.target.value));
      this.dom.cmdInput.addEventListener('keydown', (e) => this.handleCmdKeydown(e));

      document.querySelectorAll('[data-open-submit]').forEach((btn) => btn.addEventListener('click', (e) => {
        e.preventDefault();
        this.openSubmitModal(btn.dataset.openSubmit);
      }));
      this.dom.closeSubmitBtn.addEventListener('click', () => this.closeSubmitModal());
      this.dom.submitModal.addEventListener('click', (e) => { if (e.target === this.dom.submitModal) this.closeSubmitModal(); });
      this.dom.submitModal.addEventListener('keydown', (e) => this.trapFocus(e, this.dom.submitModal));
      [this.dom.submitForm, this.dom.scenarioForm].forEach((form) => form.addEventListener('submit', (e) => { e.preventDefault(); this.handleFormSubmit(form); }));

      window.addEventListener('scroll', () => {
        if (this._scrollTicking) return;
        this._scrollTicking = true;
        requestAnimationFrame(() => {
          this.dom.backToTop.classList.toggle('hidden', window.scrollY < 400);
          this._scrollTicking = false;
        });
      }, { passive: true });
      this.dom.backToTop.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: this.prefersReducedMotion() ? 'auto' : 'smooth' });
      });

      window.addEventListener('storage', (e) => {
        if (e.key === LENS_KEY) this.setLens(this.readLens());
        if (e.key === SAVED_KEY) this.refreshSavedFromStorage();
      });
      // Back/forward cache restores an old snapshot: re-read what may have changed since.
      window.addEventListener('pageshow', (e) => {
        if (!e.persisted) return;
        this.searchBoxes.forEach((box) => box.close());
        this.setLens(this.readLens());
        this.refreshSavedFromStorage();
      });
    }

    // After following a link within the site, start screen-reader and keyboard users at the new
    // page's heading. A first visit (or reload) is left alone so Tab still begins at the skip link.
    focusHeadingOnNavigation() {
      const nav = performance.getEntriesByType('navigation')[0];
      if (!nav || nav.type !== 'navigate' || location.hash || new URLSearchParams(location.search).has('r')) return;
      let internal = false;
      try { internal = new URL(document.referrer).origin === location.origin; } catch (err) { /* no referrer */ }
      // Study puts focus on its first card instead.
      const h1 = PAGE === 'study' ? null : document.querySelector('#page-view h1');
      if (internal && h1 && document.activeElement === document.body) h1.focus({ preventScroll: true });
    }

    // ---------- Old links: #term=slug ----------
    // Deliberately isolated from searchTerms()/Fuse: a deep link must resolve to exactly one
    // term or none, never an approximate/ranked match. Matches the term slug or an alias slug
    // against the canonical terms array, then moves on to that term's own page.
    followHashLink() {
      const match = window.location.hash.match(/#term=(.+)/);
      if (!match) return false;
      const slug = match[1];
      const found = this.terms.find(
        (t) => this.slugify(t.term) === slug || (t.aliases || []).some((a) => this.slugify(a) === slug)
      );
      if (found) {
        // ?r=1 marks an old-link arrival, and skips any stale cached copy of the pre-redesign
        // stub page (which would bounce straight back here).
        window.location.replace(`${this.termUrl(found)}?r=1`);
        return true;
      }
      // Never fall through silently: an unmatched slug must produce a visible, honest
      // "not found" signal.
      trackEvent('term_view', { term: null, category: null, source: 'deep_link', slug, found: false });
      this.showToast("Couldn't find that term — it may have been renamed. Try searching for it instead.", true);
      return false;
    }

    // ---------- Lens: The Pitch | Both | The Reality ----------
    readLens() {
      try {
        const v = localStorage.getItem(LENS_KEY);
        return LENSES.includes(v) ? v : 'both';
      } catch (err) {
        return 'both';
      }
    }

    // Purely a body attribute: CSS decides what shows, so nothing re-renders and focus stays put.
    setLens(value, { persist = false, animate = false } = {}) {
      const lens = LENSES.includes(value) ? value : 'both';
      const changed = document.body.dataset.lens !== lens;
      document.body.dataset.lens = lens;
      document.querySelectorAll('[data-lens-btn]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lensBtn === lens)));
      if (persist) {
        try { localStorage.setItem(LENS_KEY, lens); } catch (err) { /* the choice just won't be remembered */ }
      }
      if (animate && changed && !this.prefersReducedMotion()) {
        clearTimeout(this._swapTimer);
        document.body.classList.remove('lens-swap');
        void document.body.offsetWidth;
        document.body.classList.add('lens-swap');
        this._swapTimer = setTimeout(() => document.body.classList.remove('lens-swap'), 500);
      }
    }

    initLens() {
      this.setLens(this.readLens());
      document.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-lens-btn]');
        if (btn) this.setLens(btn.dataset.lensBtn, { persist: true, animate: true });
      });
    }

    // ---------- Header, compact search, docked lens bar ----------
    initHeader() {
      const form = $('header-search-form');
      const row = this.dom.header.querySelector('.header-row');
      // Keep DOM (and so Tab) order equal to visual order: the search is its own second row on phones.
      const place = () => {
        const focused = document.activeElement;
        if (MOBILE.matches) row.appendChild(form);
        else row.insertBefore(form, row.querySelector('.primary-nav'));
        if (focused && form.contains(focused)) focused.focus({ preventScroll: true });
        this.measure();
      };
      MOBILE.addEventListener('change', place);
      SHORT.addEventListener('change', () => { this.setDock(false); this.measure(); this.bindLensObserver(); });
      place();

      const sizes = new ResizeObserver(() => this.measure());
      [this.dom.header, form, this.dom.lensbar, $('consent-banner'), $('install-banner'), $('update-note')].forEach((el) => sizes.observe(el));

      const hero = document.querySelector('.search-hero .search-field');
      if (hero) {
        new IntersectionObserver(([entry]) => {
          this.heroGone = !entry.isIntersecting && entry.boundingClientRect.top < 72;
          this.setCompactSearch(this.heroGone);
        }, { rootMargin: '-72px 0px 0px 0px' }).observe(hero);
        form.addEventListener('focusout', (e) => {
          if (!form.contains(e.relatedTarget) && !this.heroGone) this.setCompactSearch(false, true);
        });
      }
      this.bindLensObserver();

      // Redacted, 360 to 640px wide: the search row stays folded until this button opens it.
      const toggle = $('search-toggle');
      if (toggle) toggle.addEventListener('click', () => this.setSearchOpen(toggle.getAttribute('aria-expanded') !== 'true', true));
    }

    setSearchOpen(open, focus = false) {
      const toggle = $('search-toggle');
      if (!toggle) return;
      toggle.setAttribute('aria-expanded', String(open));
      document.body.classList.toggle('search-open', open);
      if (!open) (this.searchBoxes || []).forEach((box) => { if (box.form.id === 'header-search-form') box.close(); });
      this.measure();
      if (focus) (open ? $('header-search') : toggle).focus();
    }

    // Publishes the height of everything pinned over the page, for CSS (scroll padding, bar
    // positions) and for the focus guard.
    measure() {
      const root = document.documentElement.style;
      const sticky = getComputedStyle(this.dom.header).position === 'sticky';
      let head = sticky ? this.dom.header.offsetHeight : 0;
      if (sticky && PAGE === 'home' && MOBILE.matches && document.body.classList.contains('search-compact')) {
        head += $('header-search-form').offsetHeight;
      }
      const lens = this.dom.lensbar.hidden ? 0 : this.dom.lensbar.offsetHeight;
      const lower = Math.max($('consent-banner').offsetHeight, $('install-banner').offsetHeight);
      const banner = lower + $('update-note').offsetHeight;       // the update message sits on top
      root.setProperty('--lower-h', `${lower}px`);
      root.setProperty('--head-h', `${head}px`);
      root.setProperty('--lens-h', `${lens}px`);
      root.setProperty('--banner-h', `${banner}px`);
      const changed = head !== this.headHeight;
      this.headHeight = head;
      this.lensHeight = lens;
      this.bannerHeight = banner;
      if (changed && this.lensObserver) this.bindLensObserver();
    }

    setCompactSearch(on, force = false) {
      const form = $('header-search-form');
      if (!on && !force && form.contains(document.activeElement)) return;  // never hide a focused field
      document.body.classList.toggle('search-compact', on);
      if (!on && PAGE === 'home') this.searchBoxes.find((b) => b.form === form).close();
      this.measure();
    }

    bindLensObserver() {
      if (this.lensObserver) this.lensObserver.disconnect();
      this.lensObserver = null;
      const row = document.querySelector('#page-view [data-lens-row]');
      if (!row) return;
      const top = Math.round(this.headHeight);
      this.lensObserver = new IntersectionObserver(([entry]) => {
        this.setDock(!entry.isIntersecting && entry.boundingClientRect.top <= top);
      }, { rootMargin: `-${top}px 0px 0px 0px` });
      this.lensObserver.observe(row);
    }

    setDock(show) {
      const bar = this.dom.lensbar;
      const on = show && !SHORT.matches;
      if (bar.hidden === !on) return;
      if (!on && bar.contains(document.activeElement)) {
        const choice = document.activeElement.dataset.lensBtn;
        const inline = document.querySelector(`#page-view [data-lens-row] [data-lens-btn="${choice}"]`);
        if (inline) inline.focus({ preventScroll: true });
      }
      bar.hidden = !on;
      this.measure();
    }

    // WCAG 2.4.11: browsers don't scroll a control that is already inside the viewport but sitting
    // under a sticky header, docked bar or bottom banner. Nudge the page so it is clear of all three.
    initFocusGuard() {
      document.addEventListener('focusin', (e) => {
        const el = e.target;
        if (!(el instanceof Element) || !el.closest('#main-content, .site-footer')) return;
        requestAnimationFrame(() => requestAnimationFrame(() => this.unobscure(el)));
        setTimeout(() => this.unobscure(el), 160);
      });
    }

    unobscure(el) {
      if (document.activeElement !== el || !el.matches(':focus-visible') || el.matches('h1, main')) return;
      const box = (el.matches('a.stretch') ? el.closest('.card') : el).getBoundingClientRect();
      const top = this.headHeight + this.lensHeight + 8;
      const bottom = window.innerHeight - this.bannerHeight - 8;
      if (box.top < top) window.scrollBy(0, box.top - top);
      else if (box.bottom > bottom) window.scrollBy(0, Math.min(box.bottom - bottom, box.top - top));
    }

    // ---------- Search fields (ARIA combobox with a listbox popup) ----------
    initSearch() {
      this.searchBoxes = Array.from(document.querySelectorAll('[data-search]'), (form) => new SearchBox(this, form));
      document.addEventListener('pointerdown', (e) => {
        this.searchBoxes.forEach((box) => { if (!box.form.contains(e.target)) box.close(); });
      });
    }

    // "/" goes to whichever search field is on screen: the hero one if visible, otherwise the header.
    focusSearch() {
      const hero = $('hero-search');
      const sticky = getComputedStyle(this.dom.header).position === 'sticky';
      if (hero && (!this.heroGone || !sticky)) { hero.focus(); return; }
      if (PAGE === 'home') this.setCompactSearch(true);
      const toggle = $('search-toggle');
      if (toggle && toggle.offsetParent) this.setSearchOpen(true);
      $('header-search').focus();
    }

    // ---------- Home: Word of the Day ----------
    initHome() {
      this.wotdIndex = this.dayOfYearIndex();
      this.renderWotd();
      $('random-wotd-btn').addEventListener('click', () => {
        this.wotdIndex = Math.floor(Math.random() * this.terms.length);
        this.renderWotd();
      });
      $('wotd-speak-btn').addEventListener('click', () => {
        const t = this.wotdTerm();
        this.speakText(`${t.term}. Definition: ${t.real}`);
      });
      $('wotd-bookmark-btn').addEventListener('click', () => this.toggleSave(this.wotdTerm()));
    }

    // The Daily game card says which puzzle is up today; the dates come from the page itself.
    renderDailyCard() {
      const el = $('daily-redacted');
      if (!el || !window.RxCore) return;
      const total = Number(el.dataset.total);
      const today = window.RxCore.schedule(el.dataset.epoch, total, new Date());
      if (today.today) el.textContent = `Puzzle #${today.today} is up today`;
      else if (today.exhausted) el.textContent = `All ${total} puzzles are unlocked`;
      else el.textContent = 'Puzzles start soon';
    }

    wotdTerm() { return this.terms[this.wotdIndex]; }

    renderWotd() {
      const t = this.wotdTerm();
      if (!t) return;
      const title = $('wotd-term-title');
      title.innerHTML = this.formatTermHTML(t.term);
      title.href = this.termUrl(t);
      $('wotd-cat-badge').textContent = t.category;
      $('wotd-playful-text').textContent = t.playful;
      $('wotd-real-text').textContent = t.real;
      const bookmark = $('wotd-bookmark-btn');
      bookmark.dataset.saveSlug = this.slugify(t.term);
      bookmark.setAttribute('aria-pressed', String(this.isSaved(t)));
      $('wotd-related').innerHTML = this.renderRelatedTerms(t);
    }

    speakText(text) {
      if (!('speechSynthesis' in window)) {
        this.showToast('Speech playback not supported in this browser.', true);
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      window.speechSynthesis.speak(utterance);
      this.showToast('🔊 Playing audio definition');
    }

    // ---------- Browse ----------
    initBrowse() {
      const params = new URLSearchParams(location.search);
      const cat = params.get('cat');
      const letter = (params.get('l') || '').toUpperCase();
      this.browse.category = CATEGORIES.some((c) => c.id === cat) ? cat : 'all';
      this.browse.query = params.get('q') || '';
      this.browse.letter = /^[A-Z#]$/.test(letter) ? letter : '';

      this.dom.termsContainer = $('terms-container');
      this.dom.mainInput = $('main-search-input');
      this.dom.clearSearchBtn = $('clear-search-btn');
      this.dom.mainInput.value = this.browse.query;

      // Pills and letters come with the page and are only updated, never replaced, so using one
      // never moves focus.
      $('category-chips-container').addEventListener('click', (e) => {
        const pill = e.target.closest('[data-cat-id]');
        if (pill) this.selectCategory(pill.dataset.catId);
      });
      $('az-container').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-letter]');
        if (!btn) return;
        this.browse.letter = this.browse.letter === btn.dataset.letter ? '' : btn.dataset.letter;
        this.renderBrowse({ keepScroll: true });
      });

      let debounce;
      let analytics;
      this.dom.mainInput.addEventListener('input', (e) => {
        clearTimeout(debounce);
        debounce = setTimeout(() => { this.browse.query = e.target.value; this.renderBrowse(); }, 120);
        // Longer debounce: one 'search' event per pause in typing, not per keystroke.
        clearTimeout(analytics);
        const query = e.target.value.trim();
        if (query) analytics = setTimeout(() => trackEvent('search', { search_term: query, results_count: this.searchTerms(query).length }), 700);
      });
      this.dom.clearSearchBtn.addEventListener('click', () => {
        this.dom.mainInput.value = '';
        this.browse.query = '';
        this.renderBrowse({ keepScroll: true });
        this.dom.mainInput.focus();
      });
      $('sort-select').addEventListener('change', (e) => {
        this.browse.sort = e.target.value;
        this.renderBrowse({ keepScroll: true });
      });
      $('reset-filters-btn').addEventListener('click', () => {
        this.resetBrowseFilters();
        this.renderBrowse();
        this.dom.mainInput.focus();
      });
      this.dom.termsContainer.addEventListener('click', (e) => this.onRowClick(e));
      this.renderBrowse();
    }

    resetBrowseFilters() {
      Object.assign(this.browse, { category: 'all', query: '', letter: '' });
      this.dom.mainInput.value = '';
    }

    selectCategory(catId) {
      this.browse.category = catId;
      this.renderBrowse({ keepScroll: true });
    }

    updatePills() {
      document.querySelectorAll('#category-chips-container [data-cat-id]').forEach((btn) => {
        const id = btn.dataset.catId;
        const count = id === 'all' ? this.terms.length
          : id === 'saved' ? this.terms.filter((t) => this.isSaved(t)).length
          : this.terms.filter((t) => t.category === id).length;
        btn.querySelector('.pill-count').textContent = count;
        btn.setAttribute('aria-pressed', String(this.browse.category === id));
      });
    }

    // The status region is cleared first and filled a moment later, so screen readers announce it.
    announceCount(message) {
      const el = $('results-count-text');
      el.textContent = '';
      clearTimeout(this._countTimer);
      this._countTimer = setTimeout(() => { el.textContent = message; }, 60);
    }

    renderBrowse({ keepScroll = false } = {}) {
      const { category, query, letter, expanded } = this.browse;
      const trimmed = query.trim();
      const list = this.getFilteredTerms();
      const body = document.querySelector('.page-body');
      const y = window.scrollY;
      body.style.minHeight = '';

      this.updatePills();
      document.querySelectorAll('#az-container [data-letter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.letter === letter)));
      this.dom.clearSearchBtn.classList.toggle('hidden', !trimmed);

      let message = `Showing ${list.length} matching ${list.length === 1 ? 'term' : 'terms'}`;
      if (category !== 'all') message += ` in ${catLabelFor(category)}`;
      if (letter) message += letter === '#' ? ' starting with a number' : ` starting with ${letter}`;
      if (trimmed) message += ` for “${trimmed}”`;
      this.announceCount(`${message}.`);

      this.dom.termsContainer.innerHTML = list.map((t) => this.renderRow(t)).join('');
      this.dom.termsContainer.querySelectorAll(':scope > li').forEach((li) => { if (expanded.has(li.dataset.slug)) this.setRowOpen(li, true); });
      this.renderEmptyState(list.length === 0);

      // A shorter result list must not yank the page upward from under the control just used.
      if (keepScroll && y > 0) {
        body.style.minHeight = `${Math.max(0, y + window.innerHeight - (body.getBoundingClientRect().top + window.scrollY))}px`;
        window.scrollTo(0, y);
      }
      this.syncBrowseUrl();
    }

    syncBrowseUrl() {
      const { category, query, letter } = this.browse;
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (category !== 'all' && category !== 'saved') params.set('cat', category);
      if (letter) params.set('l', letter);
      const search = params.toString();
      // history.state is passed through: Study mode keeps its marker there.
      history.replaceState(history.state, '', `${location.pathname}${search ? `?${search}` : ''}${location.hash}`);
    }

    renderEmptyState(isEmpty) {
      const box = $('empty-state');
      box.classList.toggle('hidden', !isEmpty);
      if (!isEmpty) return;
      const { category, query, letter } = this.browse;
      const trimmed = query.trim();
      const msg = $('empty-state-msg');
      if (trimmed && category !== 'all') {
        msg.innerHTML = `No matches in <strong>${this.escapeHtml(catLabelFor(category))}</strong> for "${this.escapeHtml(trimmed)}." <button type="button" id="empty-clear-cat-btn" class="link-btn">See results in all categories →</button>`;
        $('empty-clear-cat-btn').addEventListener('click', () => {
          this.selectCategory('all');
          this.dom.mainInput.focus();
        });
      } else if (category === 'saved' && !trimmed) {
        msg.textContent = 'No saved terms yet. Tap the heart on any word to add it here.';
      } else if (trimmed) {
        msg.textContent = `We couldn't find any pharma terms matching "${trimmed}".`;
      } else {
        msg.textContent = `No ${catLabelFor(category)} terms start with ${letter}.`;
      }
    }

    renderRow(t) {
      const slug = this.slugify(t.term);
      return `<li class="row" id="term-${slug}" data-slug="${slug}"><h3><button type="button" class="row-btn" aria-expanded="false" aria-controls="body-${slug}"><span><span class="row-name">${this.formatTermHTML(t.term)}</span><span class="row-cat">${this.escapeHtml(t.category)}</span></span><svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button></h3><div class="row-body" id="body-${slug}" hidden></div></li>`;
    }

    // Built on first expand only, so ~400 rows stay light.
    renderRowBody(t) {
      const slug = this.slugify(t.term);
      return `
        <div class="pair">
          <div class="pane pane-pitch"><h4 class="pane-label"><span aria-hidden="true">🎭</span> The Pitch (Playful)</h4><p>${this.escapeHtml(t.playful)}</p></div>
          <div class="pane pane-real"><h4 class="pane-label"><span aria-hidden="true">📋</span> The Reality (Official)</h4><p>${this.escapeHtml(t.real)}</p></div>
        </div>
        <div class="actions">
          <button type="button" class="btn save-btn" data-action="save" data-save-slug="${slug}" data-save-text aria-pressed="${this.isSaved(t)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="${HEART_PATH}"/></svg><span>Save</span></button>
          <button type="button" class="btn" data-action="speak" aria-label="Listen to ${this.escapeHtml(t.term)}">Listen</button>
          <button type="button" class="btn" data-action="share" aria-label="Copy Dose Link for ${this.escapeHtml(t.term)}">Copy Dose Link</button>
          <a class="btn" href="${this.termUrl(t)}">Open full page</a>
        </div>
        ${this.renderRelatedTerms(t)}`;
    }

    setRowOpen(li, open) {
      const body = li.querySelector('.row-body');
      if (open && !body.firstElementChild) {
        const t = this.findBySlug(li.dataset.slug);
        if (!t) return;
        body.innerHTML = this.renderRowBody(t);
      }
      body.hidden = !open;
      li.classList.toggle('is-open', open);
      li.querySelector('.row-btn').setAttribute('aria-expanded', String(open));
      if (open) this.browse.expanded.add(li.dataset.slug);
      else this.browse.expanded.delete(li.dataset.slug);
    }

    onRowClick(e) {
      const li = e.target.closest('li[data-slug]');
      if (!li) return;
      if (e.target.closest('.row-btn')) {
        this.setRowOpen(li, !li.classList.contains('is-open'));
        return;
      }
      const chip = e.target.closest('[data-related-slug]');
      if (chip && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0)) {
        const related = this.findBySlug(chip.dataset.relatedSlug);
        if (related) { e.preventDefault(); this.jumpToRow(related); }
        return;
      }
      const action = e.target.closest('[data-action]');
      if (!action) return;
      const t = this.findBySlug(li.dataset.slug);
      if (action.dataset.action === 'speak') this.speakText(`${t.term}. ${t.real}`);
      else if (action.dataset.action === 'share') this.shareTerm(t);
      else if (action.dataset.action === 'save') this.toggleSave(t);
    }

    // Clears filters so the row is guaranteed present, opens it, focuses it, scrolls to it and
    // pulses it. Used by Cmd+K and related-term chips while on Browse.
    jumpToRow(t) {
      this.resetBrowseFilters();
      const slug = this.slugify(t.term);
      this.browse.expanded.add(slug);
      this.renderBrowse();
      const li = $(`term-${slug}`);
      if (!li) return;
      li.querySelector('.row-btn').focus({ preventScroll: true });
      const settled = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
      settled.then(() => requestAnimationFrame(() => {
        const go = () => li.scrollIntoView({ block: 'start' });
        go();
        li.classList.add('deep-link-highlight');
        setTimeout(() => li.classList.remove('deep-link-highlight'), 1700);
        // Off-screen rows have estimated heights until painted; settle once more.
        setTimeout(go, 120);
      }));
    }

    renderRelatedTerms(t) {
      const related = this.getRelatedTerms(t);
      if (related.length === 0) return '';
      const chips = related.map((r) => `<a class="related-chip" data-related-slug="${this.slugify(r.term)}" href="${this.termUrl(r)}">${this.formatTermHTML(r.term)}</a>`).join('');
      return `<div class="related"><span class="related-label">More from ${this.escapeHtml(t.category)}:</span>${chips}</div>`;
    }

    // ---------- Saved ----------
    initSaved() {
      $('saved-grid').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-save-slug]');
        if (btn) this.toggleSave(this.findBySlug(btn.dataset.saveSlug));
      });
      $('copy-study-btn').addEventListener('click', () => this.copyStudyLink());
      this.renderSaved();
    }

    // A link that carries term IDs (slugs) and nothing else.
    copyStudyLink() {
      const saved = this.terms.filter((t) => this.isSaved(t)).sort((a, b) => a.term.localeCompare(b.term));
      const ids = saved.slice(0, SHARED_DECK_LIMIT).map((t) => this.slugify(t.term));
      const url = new URL(`${BASE}play/study/?ids=${ids.join(',')}`, window.location.href).href;
      const status = $('copy-study-status');
      const manual = $('copy-study-manual');
      const announce = (message) => {
        status.textContent = '';
        clearTimeout(this._copyTimer);
        this._copyTimer = setTimeout(() => { status.textContent = message; }, 60);
      };
      const over = saved.length > SHARED_DECK_LIMIT ? `. It holds the first ${SHARED_DECK_LIMIT} of your ${saved.length} saved terms` : '';
      Promise.resolve()
        .then(() => navigator.clipboard.writeText(url))
        .then(() => { manual.hidden = true; announce(`Study link copied${over}`); })
        .catch(() => {
          manual.hidden = false;
          $('copy-study-url').value = url;
          announce(`Couldn't copy automatically. The link is in the box below${over}`);
        });
    }

    renderSaved() {
      const list = this.terms.filter((t) => this.isSaved(t)).sort((a, b) => a.term.localeCompare(b.term));
      const trim = (s) => (s.length > 150 ? `${s.slice(0, 149).replace(/\s+\S*$/, '')}…` : s);
      $('saved-grid').innerHTML = list.map((t) => {
        const slug = this.slugify(t.term);
        return `<article class="card" data-slug="${slug}"><div class="card-top"><span class="tag">${this.escapeHtml(t.category)}</span><button type="button" class="icon-btn save-btn raised" data-save-slug="${slug}" aria-pressed="true" aria-label="Remove ${this.escapeHtml(t.term)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="${HEART_PATH}"/></svg></button></div><h3><a class="stretch" href="${this.termUrl(t)}">${this.formatTermHTML(t.term)}</a></h3><p><span class="s-p">${this.escapeHtml(trim(t.playful))}</span><span class="s-r">${this.escapeHtml(trim(t.real))}</span></p></article>`;
      }).join('');
      $('saved-empty').classList.toggle('hidden', list.length > 0);
      $('saved-actions').classList.toggle('hidden', list.length === 0);
      $('copy-study-note').classList.toggle('hidden', list.length === 0);
      $('copy-study-status').textContent = '';
      $('copy-study-manual').hidden = true;
      const status = $('saved-status');
      status.textContent = '';
      clearTimeout(this._savedTimer);
      this._savedTimer = setTimeout(() => { status.textContent = `${list.length} saved ${list.length === 1 ? 'term' : 'terms'}.`; }, 60);
    }

    // ---------- Term page (content is already in the HTML) ----------
    initTermPage() {
      const body = document.querySelector('[data-term-slug]');
      const t = body && this.findBySlug(body.dataset.termSlug);
      if (!t) return;
      const save = body.querySelector('[data-save-slug]');
      save.setAttribute('aria-pressed', String(this.isSaved(t)));
      save.addEventListener('click', () => this.toggleSave(t));
      body.querySelector('[data-action="speak"]').addEventListener('click', () => this.speakText(`${t.term}. ${t.real}`));
      body.querySelector('[data-action="share"]').addEventListener('click', () => this.shareTerm(t));

      // Count visits that arrive from outside the site or through an old #term= link: the
      // "did sharing work" signal.
      const redirected = new URLSearchParams(location.search).has('r');
      let internal = false;
      try { internal = new URL(document.referrer).origin === location.origin; } catch (err) { /* no referrer */ }
      if (redirected || !internal) trackEvent('term_view', { term: t.term, category: t.category, source: 'deep_link' });
      if (redirected) history.replaceState(history.state, '', location.pathname);
    }

    // ---------- Share ----------
    shareTerm(t) {
      const slug = this.slugify(t.term);
      const url = new URL(this.termUrl(t), window.location.href).href;
      navigator.clipboard.writeText(url).then(() => {
        this.showToast('🔗 Link copied to clipboard!');
        trackEvent('share', { method: 'copy_link', content_type: 'term', item_id: slug, term: t.term });
      }).catch(() => {
        this.showToast("Couldn't copy automatically — copy the address of the term's page instead.", true);
      });
    }

    // Deterministic, not fabricated: the next N terms alphabetically within the same
    // category, wrapping around. Real category membership only — never invents a
    // semantic relationship the data doesn't actually support.
    getRelatedTerms(t, count = 3) {
      const sameCategory = this.terms.filter((x) => x.category === t.category && x !== t);
      if (sameCategory.length === 0) return [];
      sameCategory.sort((a, b) => a.term.localeCompare(b.term));
      const startIndex = sameCategory.findIndex((x) => x.term.localeCompare(t.term) > 0);
      const start = startIndex === -1 ? 0 : startIndex;
      const picks = [];
      for (let i = 0; i < Math.min(count, sameCategory.length); i++) {
        picks.push(sameCategory[(start + i) % sameCategory.length]);
      }
      return picks;
    }

    updateSavedBadge() {
      this.dom.savedCount.textContent = this.savedSlugs.size;
    }

    // ---------- Cmd+K palette ----------
    openCmdModal() {
      if (!this.terms) return;
      this.searchBoxes.forEach((box) => box.close());
      if (this.dom.cmdModal.classList.contains('hidden')) this.lastFocusedEl = document.activeElement;
      this.dom.cmdModal.classList.remove('hidden');
      this.dom.cmdInput.value = '';
      this.dom.cmdInput.focus();
      this.renderCmdResults('');
    }

    closeCmdModal() {
      this.dom.cmdModal.classList.add('hidden');
      if (this.lastFocusedEl) this.lastFocusedEl.focus({ preventScroll: true });
    }

    renderCmdResults(query) {
      const trimmed = query.trim();
      this.cmdMatches = (trimmed ? this.searchTerms(trimmed) : this.terms).slice(0, RESULT_LIMIT);
      this.cmdHighlightIndex = this.cmdMatches.length ? 0 : -1;

      if (this.cmdMatches.length === 0) {
        this.dom.cmdResults.innerHTML = `<div class="cmd-option">No terms found for "${this.escapeHtml(trimmed)}"</div>`;
        this.dom.cmdInput.removeAttribute('aria-activedescendant');
        return;
      }

      this.dom.cmdResults.innerHTML = this.cmdMatches.map((t, i) => `
        <div id="cmd-opt-${i}" role="option" aria-selected="false" data-index="${i}" class="cmd-option">
          <span class="cmd-text">
            <span class="cmd-cat">${this.escapeHtml(t.category)}</span>
            <span class="cmd-term">${this.formatTermHTML(t.term)}</span>
            <span class="cmd-snip"><span class="s-p">${this.escapeHtml(t.playful)}</span><span class="s-r">${this.escapeHtml(t.real)}</span></span>
          </span>
          <span class="opt-enter" aria-hidden="true">↵</span>
        </div>`).join('');

      this.dom.cmdResults.querySelectorAll('[data-index]').forEach((el) => {
        el.addEventListener('click', () => this.selectCmdTerm(this.cmdMatches[Number(el.dataset.index)]));
        el.addEventListener('mousemove', () => {
          if (this.cmdHighlightIndex !== Number(el.dataset.index)) { this.cmdHighlightIndex = Number(el.dataset.index); this.updateCmdHighlight(); }
        });
      });
      this.updateCmdHighlight();
    }

    updateCmdHighlight() {
      this.dom.cmdResults.querySelectorAll('[data-index]').forEach((el) => {
        const active = Number(el.dataset.index) === this.cmdHighlightIndex;
        el.setAttribute('aria-selected', String(active));
        el.classList.toggle('is-active', active);
        if (active) el.scrollIntoView({ block: 'nearest' });
      });
      if (this.cmdHighlightIndex >= 0) this.dom.cmdInput.setAttribute('aria-activedescendant', `cmd-opt-${this.cmdHighlightIndex}`);
      else this.dom.cmdInput.removeAttribute('aria-activedescendant');
    }

    handleCmdKeydown(e) {
      if (!this.cmdMatches.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.cmdHighlightIndex = (this.cmdHighlightIndex + 1) % this.cmdMatches.length;
        this.updateCmdHighlight();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.cmdHighlightIndex = (this.cmdHighlightIndex - 1 + this.cmdMatches.length) % this.cmdMatches.length;
        this.updateCmdHighlight();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (this.cmdHighlightIndex >= 0) this.selectCmdTerm(this.cmdMatches[this.cmdHighlightIndex]);
      }
    }

    // On Browse the term opens in the list; anywhere else it opens its own page.
    selectCmdTerm(t) {
      this.closeCmdModal();
      if (PAGE === 'browse') this.jumpToRow(t);
      else window.location.assign(this.termUrl(t));
    }

    // ---------- Submit-a-term modal ----------
    // Two forms share the dialog: a new term, or an idea for the Fair Balance Audit.
    openSubmitModal(variant) {
      this.searchBoxes.forEach((box) => box.close());
      this.lastFocusedEl = document.activeElement;
      const scenario = variant === 'scenario';
      $('submit-modal-title').textContent = scenario ? 'Suggest an audit scenario' : 'Propose a New Term';
      $('submit-modal-intro').textContent = scenario
        ? 'Describe a mock piece the Fair Balance Audit could use. We read every submission.'
        : 'Know pharma jargon we missed? Send it in — we read every submission.';
      $('scenario-warning').hidden = !scenario;
      this.dom.scenarioForm.hidden = !scenario;
      this.dom.submitForm.hidden = scenario;
      if (scenario) this.dom.submitModal.setAttribute('aria-describedby', 'scenario-warning');
      else this.dom.submitModal.removeAttribute('aria-describedby');
      this.dom.submitModal.classList.remove('hidden');
      const focusable = this.focusableIn(this.dom.submitModal);
      if (focusable.length) focusable[0].focus();
    }

    focusableIn(el) {
      return Array.from(el.querySelectorAll('button, input:not([type="hidden"]), select, textarea, [href]'))
        .filter((node) => !node.disabled && !node.closest('[hidden]'));
    }

    closeSubmitModal() {
      this.dom.submitModal.classList.add('hidden');
      if (this.lastFocusedEl) this.lastFocusedEl.focus();
    }

    trapFocus(e, modal) {
      if (e.key !== 'Tab') return;
      const focusable = this.focusableIn(modal);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    async handleFormSubmit(form) {
      const submitBtn = form.querySelector('button[type="submit"]');
      const originalText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Sending…';

      try {
        const res = await fetch(FORMSPREE_ENDPOINT, {
          method: 'POST',
          body: new FormData(form),
          headers: { Accept: 'application/json' },
        });

        if (res.ok) {
          this.showToast('🎉 Thanks — we read every submission.');
          this.fireConfetti({ particleCount: 80, spread: 80, origin: { y: 0.6 } });
          // Only the controlled-vocabulary category, never the free-text term/definition
          // fields someone typed — those don't belong in analytics.
          if (form === this.dom.submitForm) trackEvent('term_submitted', { category: form.elements.category.value || 'unspecified' });
          this.closeSubmitModal();
          form.reset();
        } else {
          const data = await res.json().catch(() => null);
          const msg = data && Array.isArray(data.errors) && data.errors.length
            ? data.errors.map((err) => err.message).join(', ')
            : 'Something went wrong — try again in a bit.';
          this.showToast(msg, true);
        }
      } catch (err) {
        this.showToast('Network error — check your connection and try again.', true);
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
      }
    }

    // ---------- Toast ----------
    // `silent` toasts are visual confirmation only (no role, hidden from assistive tech, not
    // clickable) for places that already announce the same thing through their own live region,
    // so a screen reader doesn't hear it twice and a toast can never sit over a tappable control.
    // `key` replaces any earlier toast with that key instead of stacking them.
    showToast(message, isError = false, { silent = false, key = null, duration = null } = {}) {
      if (key) this.dom.toastContainer.querySelectorAll('[data-toast-key]').forEach((el) => { if (el.dataset.toastKey === key) el.remove(); });
      const toast = document.createElement('div');
      if (silent) toast.setAttribute('aria-hidden', 'true');
      else toast.setAttribute('role', 'status');
      if (key) toast.dataset.toastKey = key;
      toast.className = `toast toast-out${isError ? ' toast-error' : ''}${silent ? ' toast-silent' : ''}`;
      toast.textContent = message;
      this.dom.toastContainer.appendChild(toast);

      requestAnimationFrame(() => toast.classList.remove('toast-out'));
      setTimeout(() => {
        toast.classList.add('toast-out');
        setTimeout(() => toast.remove(), 300);
      }, duration || (isError ? 4200 : 2600));
    }

    // ---------- Study mode ----------
    // Flashcard review. Its progress lives under its own localStorage key, entirely separate
    // from Save/heart. It lives at /play/study/ (?src=saved or ?ids=a,b,c pick a deck). The lens
    // does not apply here: a flashcard always reveals both sides.

    loadStudy() {
      // Null-prototype so a slug can never collide with an Object.prototype member.
      const state = Object.create(null);
      let raw;
      try {
        raw = localStorage.getItem(STUDY_KEY);
      } catch (err) {
        this.studyStorageOk = false;
        return state;
      }
      if (!raw) return state;
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return state;
        for (const [slug, v] of Object.entries(parsed)) {
          // Slugs are [a-z0-9-] by construction; anything else (including "__proto__") is junk.
          if (!/^[a-z0-9-]+$/.test(slug)) continue;
          if (v && (v.status === 'known' || v.status === 'learning')) {
            state[slug] = { status: v.status, updatedAt: Number.isFinite(v.updatedAt) ? v.updatedAt : 0 };
          }
        }
      } catch (err) {
        // Corrupt JSON: fall back to an empty state; the next write replaces it.
      }
      return state;
    }

    persistStudy() {
      try {
        localStorage.setItem(STUDY_KEY, JSON.stringify(this.studyState));
        this.studyStorageOk = true;
      } catch (err) {
        this.studyStorageOk = false;
      }
      this.renderStudyNote();
    }

    renderStudyNote() {
      this.dom.studyNoteExtra.textContent = this.studyStorageOk
        ? ''
        : ' Your browser is blocking storage right now, so this session will not be saved.';
    }

    // Orphaned slugs (terms removed from the dataset since) are simply never looked up.
    studyStatus(t) {
      const entry = this.studyState[this.slugify(t.term)];
      return entry ? entry.status : null;
    }

    shuffle(list) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    }

    emptyStudySession() {
      return { deck: [], index: 0, revealed: false, requeued: new Set(), results: new Map(), lastGrade: null };
    }

    studyShowingCard() {
      const s = this.study;
      return s.deck.length > 0 && s.index < s.deck.length;
    }

    studyCanGrade() {
      return this.studyOpen && this.studyShowingCard() && this.study.revealed;
    }

    buildStudyDeck(kind) {
      let list;
      if (kind === 'shared') {
        list = this.sharedDeck.slice();    // exactly the linked terms, known or not
      } else if (kind === 'learning') {
        list = this.terms.filter((t) => this.studyStatus(t) === 'learning');
      } else if (kind === 'saved') {
        // Reads the existing Save/heart set (savedSlugs); never writes to it or keeps a second list.
        // Not-yet-known like the other decks, so finishing it reaches the summary.
        list = this.terms.filter((t) => this.isSaved(t) && this.studyStatus(t) !== 'known');
      } else if (kind.startsWith('cat:')) {
        const id = kind.slice(4);
        list = this.terms.filter((t) => t.category === id && this.studyStatus(t) !== 'known');
      } else {
        list = this.terms.filter((t) => this.studyStatus(t) !== 'known');
      }
      return this.shuffle(list);
    }

    renderStudyDeckOptions() {
      const sel = this.dom.studyDeck;
      const count = (pred) => this.terms.filter(pred).length;
      const cats = CATEGORIES.filter((c) => c.id !== 'all' && c.id !== 'saved');
      if (sel.options.length === 0) {
        sel.innerHTML = `${this.sharedDeck ? '<option value="shared"></option>' : ''}`
          + '<option value="unknown"></option><option value="learning"></option><option value="saved"></option>'
          + `<optgroup label="By category">${cats.map((c) => `<option value="cat:${this.escapeHtml(c.id)}"></option>`).join('')}</optgroup>`;
      }
      // Built once; afterwards only the text changes, so refreshing counts never disturbs a
      // select the user is in the middle of using.
      const byValue = (v) => Array.from(sel.options).find((o) => o.value === v);
      if (this.sharedDeck) byValue('shared').textContent = `Shared deck (${this.sharedDeck.length})`;
      byValue('unknown').textContent = `All terms not yet marked known (${count((t) => this.studyStatus(t) !== 'known')} left)`;
      byValue('learning').textContent = `Still learning only (${count((t) => this.studyStatus(t) === 'learning')})`;
      byValue('saved').textContent = `Saved terms (${count((t) => this.isSaved(t) && this.studyStatus(t) !== 'known')} left)`;
      cats.forEach((c) => {
        byValue(`cat:${c.id}`).textContent = `${c.label} (${count((t) => t.category === c.id && this.studyStatus(t) !== 'known')} left)`;
      });
      sel.value = this.studyDeckKind;
    }

    updateStudyProgress() {
      const n = this.terms.length;
      const known = this.terms.filter((t) => this.studyStatus(t) === 'known').length;
      const learning = this.terms.filter((t) => this.studyStatus(t) === 'learning').length;
      this.dom.studyKnown.textContent = `Known: ${known} of ${n}`;
      this.dom.studyLearning.textContent = `Still learning: ${learning}`;
      this.renderStudyDeckOptions();
    }

    startStudySession(kind) {
      this.studyDeckKind = kind;
      this.study = this.emptyStudySession();
      this.study.deck = this.buildStudyDeck(kind);
      this.renderStudy();
    }

    renderStudy() {
      const s = this.study;
      const d = this.dom;
      const empty = s.deck.length === 0;
      const done = !empty && s.index >= s.deck.length;
      d.studyCard.hidden = empty || done;
      d.studyEmpty.hidden = !empty;
      d.studySummary.hidden = !done;
      this.updateStudyProgress();
      this.renderStudyProgressBar(empty);
      if (empty) d.studyEmptyMsg.textContent = this.studyEmptyMessage();
      if (!empty && !done) {
        const t = s.deck[s.index];
        d.studyPosition.textContent = this.studyRemainingText();
        d.studyCategory.textContent = t.category;
        d.studyTerm.innerHTML = this.formatTermHTML(t.term);
        d.studyPlayful.textContent = t.playful;
        d.studyReal.textContent = t.real;
        this.renderStudyReveal();
      } else if (done) {
        const outcomes = Array.from(s.results.values());
        d.studySumKnown.textContent = `Got it: ${outcomes.filter((x) => x === 'known').length}`;
        d.studySumLearning.textContent = `Still learning: ${outcomes.filter((x) => x === 'learning').length}`;
        d.studyReviewLearning.hidden = !this.terms.some((t) => this.studyStatus(t) === 'learning');
        d.studySummaryUndo.hidden = !s.lastGrade;
      }
    }

    // Share of this session's deck already graded. A requeue lengthens the deck and advances the
    // index together, so this only rises (Undo aside). Decorative to assistive tech beyond its
    // name and value: the live region already says how many cards are left.
    renderStudyProgressBar(empty) {
      const s = this.study;
      const total = s.deck.length;
      const pct = empty ? 0 : Math.round((Math.min(s.index, total) / total) * 100);
      this.dom.studyProgressFill.style.width = `${pct}%`;
      this.dom.studyProgress.setAttribute('aria-valuenow', String(pct));
      this.dom.studyProgress.setAttribute('aria-valuetext', empty ? 'No cards in this deck' : `${pct}% of this deck studied this session`);
    }

    studyEmptyMessage() {
      if (this.studyDeckKind === 'saved') {
        return this.terms.some((t) => this.isSaved(t))
          ? 'Every saved term is already marked known. Save more terms with the heart, or pick another deck above.'
          : 'You have not saved any terms yet. Tap the heart on a term in the dictionary, then come back, or pick another deck above.';
      }
      return 'This deck has no cards right now. Pick another deck above, or go back to the dictionary.';
    }

    // The reveal is a disclosure: the trigger carries aria-expanded/aria-controls and the
    // controlled region is hidden until it opens. Grading stays disabled until then, so a
    // "known" can't be reported before recall has been attempted.
    renderStudyReveal() {
      const s = this.study;
      const d = this.dom;
      d.studyFront.classList.toggle('hidden', s.revealed);
      d.studyReveal.setAttribute('aria-expanded', String(s.revealed));
      d.studyDefinition.classList.toggle('hidden', !s.revealed);
      d.studyLearningBtn.disabled = !s.revealed;
      d.studyKnownBtn.disabled = !s.revealed;
      d.studyUndo.disabled = !s.lastGrade;
    }

    announceStudy(message) {
      const el = this.dom.studyLive;
      el.textContent = '';
      clearTimeout(this._studyLiveTimer);
      // Cleared first, then set on a tick, so an identical message still re-announces.
      this._studyLiveTimer = setTimeout(() => { el.textContent = message; }, 60);
    }

    // Cards left, counting the one on screen. Deliberately not "Card i of M": a requeued card
    // grows M, which reads as the deck getting bigger. A requeue moves the index and the deck
    // length up together, so this number holds steady for that grade and otherwise only falls
    // (it rises only if the learner uses Undo).
    studyRemainingText() {
      const n = this.study.deck.length - this.study.index;
      return `${n} ${n === 1 ? 'card' : 'cards'} left`;
    }

    studyCardAnnouncement() {
      return `${this.studyRemainingText()}.`;
    }

    // Focus rules, kept deliberately predictable:
    //   new card / start      -> the term heading (screen readers read the term; Tab reaches Show definition)
    //   after Show definition -> the definition group (its button just disappeared, so focus must move)
    //   after Undo            -> the definition group (the card comes back already revealed)
    //   session finished      -> the summary heading
    //   empty deck            -> the empty-state heading
    //   Close                 -> back to the previous page
    // Changing the deck never steals focus from the select the user is using.
    focusStudy(kind) {
      const d = this.dom;
      const target = { card: d.studyTerm, definition: d.studyDefinition, summary: d.studySummaryTitle, empty: d.studyEmptyTitle }[kind];
      if (target) target.focus();
    }

    focusStudyStart() {
      this.focusStudy(this.studyShowingCard() ? 'card' : 'empty');
    }

    // Reads a ?ids= list: unknown IDs are skipped and counted, repeats ignored, 50 cards at most.
    readSharedDeck(raw) {
      const ids = [...new Set(raw.split(',').map((v) => v.trim().toLowerCase()).filter(Boolean))];
      const found = [];
      let skipped = 0;
      ids.forEach((id) => {
        const t = this.terms.find((x) => this.slugify(x.term) === id || (x.aliases || []).some((a) => this.slugify(a) === id));
        if (!t) skipped += 1;
        else if (!found.includes(t)) found.push(t);
      });
      return { terms: found.slice(0, SHARED_DECK_LIMIT), skipped, over: Math.max(0, found.length - SHARED_DECK_LIMIT) };
    }

    initStudyPage() {
      this.studyState = this.loadStudy();
      this.initStudy();
      const params = new URLSearchParams(location.search);
      let note = '';
      if (params.has('ids')) {
        const { terms, skipped, over } = this.readSharedDeck(params.get('ids'));
        const skippedText = skipped ? ` ${skipped} unrecognized ${skipped === 1 ? 'ID was' : 'IDs were'} skipped.` : '';
        if (terms.length) {
          this.sharedDeck = terms;
          this.studyDeckKind = 'shared';
          note = `Deck from a shared link: ${terms.length} ${terms.length === 1 ? 'term' : 'terms'}.${skippedText}`;
          if (over) note += ` ${over} more left out: a shared deck holds ${SHARED_DECK_LIMIT} at most.`;
        } else {
          note = `Nothing in that link matched a term, so this is the full deck.${skippedText}`;
        }
      } else if (params.get('src') === 'saved') {
        this.studyDeckKind = 'saved';
      }
      this.dom.studyDeckNote.textContent = note;
      this.dom.studyDeckNote.hidden = !note;
      this.dom.studyNote.hidden = false;
      this.studyOpen = true;
      this.startStudySession(this.studyDeckKind);
      // Arriving from inside the site, start on the card, as opening Study always did. A direct
      // visit is left alone so Tab begins at the skip link.
      let internal = false;
      try { internal = new URL(document.referrer).origin === location.origin; } catch (err) { /* no referrer */ }
      if (internal && (document.activeElement === document.body || !document.activeElement)) this.focusStudyStart();
      const left = this.studyShowingCard() ? this.studyCardAnnouncement() : 'Nothing left to study in this deck.';
      this.announceStudy(note ? `${note} ${left}` : left);
      trackEvent('study_started');
    }

    // Close and "Back to dictionary" return to the page you came from, if it was on this site.
    leaveStudy(fallback) {
      let back = false;
      try {
        const from = new URL(document.referrer);
        back = from.origin === location.origin && from.pathname !== location.pathname && history.length > 1;
      } catch (err) { /* no referrer */ }
      if (back) history.back();
      else window.location.assign(fallback);
    }

    revealStudyCard() {
      if (!this.studyOpen || !this.studyShowingCard() || this.study.revealed) return;
      this.study.revealed = true;
      this.renderStudyReveal();
      this.focusStudy('definition');
      this.announceStudy('Definition revealed.');
    }

    gradeStudy(status) {
      if (!this.studyCanGrade()) return;
      const s = this.study;
      const t = s.deck[s.index];
      const slug = this.slugify(t.term);
      const prev = this.studyState[slug] ? { ...this.studyState[slug] } : null;
      // "Still learning" comes around once more this session, never twice, so a card the
      // learner keeps missing can't trap them in a loop. No scheduling beyond that.
      let pushed = false;
      if (status === 'learning' && !s.requeued.has(slug)) {
        s.deck.push(t);
        s.requeued.add(slug);
        pushed = true;
      }
      s.lastGrade = { slug, prev, prevResult: s.results.get(slug), index: s.index, pushed };
      this.studyState[slug] = { status, updatedAt: Date.now() };
      s.results.set(slug, status);
      this.persistStudy();
      s.index += 1;
      s.revealed = false;
      this.renderStudy();
      const marked = status === 'known' ? 'Got it' : 'Still learning';
      if (s.index >= s.deck.length) {
        this.focusStudy('summary');
        this.announceStudy(`Marked ${marked}. Session complete.`);
        trackEvent('study_session_completed');
      } else {
        this.focusStudy('card');
        this.announceStudy(`Marked ${marked}. ${this.studyCardAnnouncement()}`);
      }
      this.showToast(status === 'known' ? 'Marked as known' : 'Marked for review', false, { silent: true, key: 'study', duration: 1800 });
    }

    // Single-step: restores the last graded card, its previous status, and the deck as it was.
    undoStudy() {
      const s = this.study;
      const lg = s.lastGrade;
      if (!this.studyOpen || !lg) return;
      if (lg.pushed) {
        s.deck.pop();
        s.requeued.delete(lg.slug);
      }
      if (lg.prev) this.studyState[lg.slug] = lg.prev;
      else delete this.studyState[lg.slug];
      if (lg.prevResult === undefined) s.results.delete(lg.slug);
      else s.results.set(lg.slug, lg.prevResult);
      s.index = lg.index;
      s.revealed = true;
      s.lastGrade = null;
      this.persistStudy();
      this.renderStudy();
      this.focusStudy('definition');
      this.announceStudy(`Undid the last answer. ${this.studyCardAnnouncement()} Definition shown.`);
      this.showToast('Undone last response', false, { silent: true, key: 'study', duration: 1800 });
    }

    initStudy() {
      const d = this.dom;
      d.studyClose.addEventListener('click', () => this.leaveStudy(`${BASE}play/`));
      d.studyEmptyBack.addEventListener('click', () => this.leaveStudy(`${BASE}browse/`));
      d.studySummaryBack.addEventListener('click', () => this.leaveStudy(`${BASE}browse/`));
      d.studyReveal.addEventListener('click', () => this.revealStudyCard());
      d.studyKnownBtn.addEventListener('click', () => this.gradeStudy('known'));
      d.studyLearningBtn.addEventListener('click', () => this.gradeStudy('learning'));
      d.studyUndo.addEventListener('click', () => this.undoStudy());
      d.studySummaryUndo.addEventListener('click', () => this.undoStudy());
      d.studyReviewLearning.addEventListener('click', () => {
        this.startStudySession('learning');
        this.focusStudyStart();
        this.announceStudy(this.studyShowingCard() ? this.studyCardAnnouncement() : 'Nothing left to study in this deck.');
        trackEvent('study_started');
      });
      d.studyDeck.addEventListener('change', (e) => {
        this.startStudySession(e.target.value);
        const n = this.study.deck.length;
        this.announceStudy(n ? `Deck changed. ${n} ${n === 1 ? 'card' : 'cards'}.` : 'Deck changed. Nothing left to study in this deck.');
      });
      document.addEventListener('keydown', (e) => this.onStudyKeydown(e));
      this.initStudySwipe();
      this.renderStudyNote();
    }

    // Keys are scoped to the study view (or the bare page when nothing is focused) and step
    // aside for every control that has its own keyboard behaviour.
    onStudyKeydown(e) {
      if (!this.studyOpen || e.repeat || e.defaultPrevented) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;  // never shadow Cmd/Ctrl+K and friends
      if (!this.dom.cmdModal.classList.contains('hidden') || !this.dom.submitModal.classList.contains('hidden')) return;
      const t = e.target;
      if (t && (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || t.isContentEditable)) return;
      const inScope = t === document.body || t === document.documentElement || this.dom.studyView.contains(t);
      if (!inScope) return;

      if (e.key === ' ' || e.key === 'Enter') {
        // Focused buttons/links activate themselves natively; handling it here too would double-fire.
        if (t && t.closest && t.closest('button, a, [role="button"]')) return;
        if (!this.studyShowingCard() || this.study.revealed) return;
        e.preventDefault();
        this.revealStudyCard();
      } else if (e.key === 'ArrowRight') {
        if (this.studyCanGrade()) { e.preventDefault(); this.gradeStudy('known'); }
      } else if (e.key === 'ArrowLeft') {
        if (this.studyCanGrade()) { e.preventDefault(); this.gradeStudy('learning'); }
      } else if (e.key === 'u' || e.key === 'U') {
        if (this.study.lastGrade) { e.preventDefault(); this.undoStudy(); }
      }
    }

    // Swipe is a convenience layered on top of the buttons and keys, never the only path.
    // Touch and pen only (a mouse drag would fight text selection); only after the reveal;
    // vertical movement is left to the browser via touch-action: pan-y.
    initStudySwipe() {
      const card = this.dom.studyCard;
      let drag = null;
      const threshold = () => Math.max(80, card.offsetWidth * 0.25);

      card.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' || !this.studyCanGrade()) return;
        if (e.target.closest('button, a, select, input, textarea')) return;
        drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, locked: false };
      });

      card.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.x0;
        const dy = e.clientY - drag.y0;
        if (!drag.locked) {
          if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
          if (Math.abs(dy) > Math.abs(dx)) { drag = null; return; }  // a scroll, not a swipe
          drag.locked = true;
          card.setPointerCapture(e.pointerId);
          card.classList.add('is-dragging');
        }
        drag.dx = dx;
        card.style.transform = `translateX(${dx}px)`;
        this.updateSwipeBadge(dx, threshold());
      });

      const finish = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const { dx, locked } = drag;
        drag = null;
        if (!locked) return;
        card.classList.remove('is-dragging');
        this.hideSwipeBadge();
        const commit = e.type === 'pointerup' && Math.abs(dx) >= threshold() && this.studyCanGrade();
        const reduce = this.prefersReducedMotion();
        if (commit) {
          const status = dx > 0 ? 'known' : 'learning';
          if (reduce) {
            this.resetStudyCardVisuals();
            this.gradeStudy(status);
          } else {
            card.classList.add('is-settling');
            card.style.transform = `translateX(${dx > 0 ? '' : '-'}110%)`;
            card.style.opacity = '0';
            setTimeout(() => {
              this.resetStudyCardVisuals();
              this.gradeStudy(status);
            }, 180);
          }
        } else if (reduce) {
          this.resetStudyCardVisuals();
        } else {
          card.classList.add('is-settling');
          card.style.transform = '';
          setTimeout(() => card.classList.remove('is-settling'), 190);
        }
      };
      card.addEventListener('pointerup', finish);
      card.addEventListener('pointercancel', finish);
    }

    updateSwipeBadge(dx, threshold) {
      const badge = this.dom.studySwipeBadge;
      if (Math.abs(dx) < 24) { badge.classList.add('hidden'); return; }
      const known = dx > 0;
      badge.textContent = known ? 'Got it' : 'Still learning';
      badge.className = `swipe-badge ${known ? 'known' : 'learning'}${Math.abs(dx) >= threshold ? ' commit' : ''}`;
    }

    hideSwipeBadge() {
      this.dom.studySwipeBadge.classList.add('hidden');
    }

    resetStudyCardVisuals() {
      const card = this.dom.studyCard;
      card.classList.remove('is-dragging', 'is-settling');
      card.style.transform = '';
      card.style.opacity = '';
      this.hideSwipeBadge();
    }

    fireConfetti(opts) {
      if (this.prefersReducedMotion() || typeof confetti !== 'function') return;
      // The library's default canvas is appended outside <main> with no accessible hiding, which
      // axe's `region` rule flags while it animates. Own it instead: one decorative canvas,
      // aria-hidden, created on first use, same settings the library would have used.
      if (!this._confettiFn) {
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-hidden', 'true');
        Object.assign(canvas.style, { position: 'fixed', top: '0', left: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '100' });
        document.body.appendChild(canvas);
        this._confettiFn = confetti.create(canvas, { resize: true });
      }
      this._confettiFn(opts);
    }
  }

  // One ARIA combobox with a listbox popup (WAI-ARIA APG combobox pattern). Focus stays in the
  // input; aria-activedescendant marks the active option.
  class SearchBox {
    constructor(app, form) {
      this.app = app;
      this.form = form;
      this.input = form.querySelector('input');
      this.list = form.querySelector('[role="listbox"]');
      this.status = form.querySelector('[role="status"]');
      this.matches = [];
      this.active = -1;

      this.input.addEventListener('input', () => {
        this.render();
        clearTimeout(this.analyticsTimer);
        const query = this.input.value.trim();
        if (query && app.terms) this.analyticsTimer = setTimeout(() => trackEvent('search', { search_term: query, results_count: app.searchTerms(query).length }), 700);
      });
      this.input.addEventListener('keydown', (e) => this.onKeydown(e));
      form.addEventListener('focusout', (e) => { if (!form.contains(e.relatedTarget)) this.close(); });
      this.list.addEventListener('mousedown', (e) => e.preventDefault());   // keep focus in the input
      this.list.addEventListener('click', (e) => {
        const option = e.target.closest('[role="option"]');
        if (option) this.choose(Number(option.dataset.index));
      });
      form.addEventListener('submit', (e) => this.onSubmit(e));
    }

    get isOpen() { return !this.list.hidden; }

    render() {
      const query = this.input.value.trim();
      if (!query) { this.close(); this.announce(''); return; }
      if (!this.app.terms) return;
      const all = this.app.searchTerms(query);
      this.matches = all.slice(0, RESULT_LIMIT);
      this.active = -1;
      this.input.removeAttribute('aria-activedescendant');
      this.list.innerHTML = this.matches.map((t, i) => `<li role="option" id="${this.list.id}-o${i}" data-index="${i}" aria-selected="false"><span>${this.app.formatTermHTML(t.term)}</span><span class="opt-meta"><span class="opt-cat">${this.app.escapeHtml(t.category)}</span><span class="opt-enter" aria-hidden="true">↵</span></span></li>`).join('');
      const found = this.matches.length > 0;
      this.list.hidden = !found;
      this.input.setAttribute('aria-expanded', String(found));
      if (!found) this.announce('No matching terms. Press Enter to search the full list.');
      else if (all.length > this.matches.length) this.announce(`Showing ${this.matches.length} of ${all.length} matching terms. Use up and down arrows to review.`);
      else this.announce(`${all.length} matching ${all.length === 1 ? 'term' : 'terms'}. Use up and down arrows to review.`);
    }

    announce(message) {
      clearTimeout(this.statusTimer);
      this.status.textContent = '';
      if (message) this.statusTimer = setTimeout(() => { this.status.textContent = message; }, 150);
    }

    setActive(index) {
      this.active = index;
      Array.from(this.list.children).forEach((option, i) => {
        const on = i === index;
        option.classList.toggle('is-active', on);
        option.setAttribute('aria-selected', String(on));
        if (on) option.scrollIntoView({ block: 'nearest' });
      });
      if (index >= 0) this.input.setAttribute('aria-activedescendant', this.list.children[index].id);
      else this.input.removeAttribute('aria-activedescendant');
    }

    close() {
      this.list.hidden = true;
      this.list.innerHTML = '';
      this.matches = [];
      this.active = -1;
      this.input.setAttribute('aria-expanded', 'false');
      this.input.removeAttribute('aria-activedescendant');
    }

    onKeydown(e) {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (e.altKey && e.key === 'ArrowUp') { this.close(); return; }
        if (!this.isOpen) {
          this.render();
          if (e.altKey) return;   // Alt+Down opens the list without choosing
        }
        const n = this.matches.length;
        if (!n || e.altKey) return;
        if (e.key === 'ArrowDown') this.setActive((this.active + 1) % n);
        else this.setActive(this.active <= 0 ? n - 1 : this.active - 1);
      } else if (e.key === 'Enter') {
        if (this.isOpen && this.active >= 0) { e.preventDefault(); this.choose(this.active); }
      } else if (e.key === 'Escape') {
        // First Escape closes the list, the next clears the field; only an empty, closed
        // field lets Escape travel on (to Study mode, for instance).
        if (this.isOpen) { e.preventDefault(); e.stopPropagation(); this.close(); this.announce(''); }
        else if (this.input.value) { e.preventDefault(); e.stopPropagation(); this.input.value = ''; this.announce(''); }
      } else if (['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        if (this.active >= 0) this.setActive(-1);
      } else if (e.key === 'Tab') {
        this.close();
      }
    }

    choose(index) {
      const t = this.matches[index];
      if (!t) return;
      this.close();
      window.location.assign(this.app.termUrl(t));
    }

    // Enter with no active option (or the arrow button) searches the full list.
    onSubmit(e) {
      const query = this.input.value.trim();
      if (PAGE === 'browse' && this.app.dom.mainInput) {
        e.preventDefault();
        this.close();
        this.app.resetBrowseFilters();
        this.app.browse.query = query;
        this.app.dom.mainInput.value = query;
        this.input.value = '';
        this.app.renderBrowse();
        this.app.dom.mainInput.focus();
      } else if (!query) {
        e.preventDefault();
        window.location.assign(`${BASE}browse/`);
      }
    }
  }

  function catLabelFor(catId) {
    const found = CATEGORIES.find((c) => c.id === catId);
    return found ? found.label : catId;
  }

  // ---------- A newer version has taken over ----------
  // A new service worker controls this page, but the page itself is still the old one. Say so and
  // leave the reload to the reader. Nothing appears while a guess is under way.
  function createUpdateNotice() {
    const busy = new Set();
    let waiting = false;
    let dismissed = false;
    const region = () => document.getElementById('update-note');

    function draw() {
      const el = region();
      const show = waiting && !dismissed && busy.size === 0;
      if (show === el.childElementCount > 0) return;
      el.innerHTML = show
        ? '<div class="update-row"><div class="wrap banner-row"><p>A new version is available. Reload when you’re ready.</p><div class="banner-actions"><button type="button" class="btn btn-primary" data-update="reload">Reload</button><button type="button" class="icon-btn" data-update="dismiss" aria-label="Dismiss new version message">&times;</button></div></div></div>'
        : '';
    }

    document.addEventListener('click', (e) => {
      const button = e.target instanceof Element && e.target.closest('[data-update]');
      if (!button) return;
      if (button.dataset.update === 'reload') { window.location.reload(); return; }
      dismissed = true;
      draw();
      document.getElementById('main-content').focus({ preventScroll: true });
    });

    return {
      arrived() { waiting = true; dismissed = false; draw(); },
      setBusy(key, on) {
        if (on) busy.add(key); else busy.delete(key);
        draw();
      },
    };
  }
  const updates = createUpdateNotice();

  // Registered independently of the (async) data load: the `load` event may well have already
  // fired by the time this runs, and a listener attached after that point would never fire.
  // BASE points at the site root, so the worker's scope covers every page from any depth.
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    // A worker taking over a page that had none is a first visit, not a new version.
    let controlled = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (controlled) updates.arrived();
      controlled = true;
    });
    const register = () => navigator.serviceWorker.register(`${BASE}sw.js`).catch((err) => console.warn('SW registration failed', err));
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register);
  }
  registerServiceWorker();

  // Shows the cookie-consent banner if no prior choice is stored, loads GA on accept, and
  // never shows again once a choice (either way) has been made. Returns a Promise that
  // resolves once the consent question has been answered (or was already answered in a
  // prior visit) — used to hold off the install-prompt banner so the two never stack.
  function initConsentBanner() {
    const banner = document.getElementById('consent-banner');
    const acceptBtn = document.getElementById('consent-accept');
    const declineBtn = document.getElementById('consent-decline');

    return new Promise((resolve) => {
      const hide = () => {
        banner.classList.add('hidden');
      };

      let stored = null;
      try { stored = localStorage.getItem(CONSENT_KEY); } catch (err) { /* private-browsing quota — treat as undecided */ }

      if (stored === 'granted') {
        loadGoogleAnalytics();
        resolve();
        return;
      }
      if (stored === 'denied') {
        resolve();
        return;
      }

      banner.classList.remove('hidden');

      acceptBtn.addEventListener('click', () => {
        try { localStorage.setItem(CONSENT_KEY, 'granted'); } catch (err) { /* app still works without persistence */ }
        loadGoogleAnalytics();
        hide();
        resolve();
      });
      declineBtn.addEventListener('click', () => {
        try { localStorage.setItem(CONSENT_KEY, 'denied'); } catch (err) { /* app still works without persistence */ }
        hide();
        resolve();
      });
    });
  }

  // Also independent of the data load — nothing here depends on the term list. Takes a
  // Promise that resolves once the consent banner has been answered, so the install banner
  // never appears while the consent banner is still showing (they'd stack at the same
  // bottom-0 position). The beforeinstallprompt listener is still registered immediately
  // regardless of consent — it's a one-shot browser event, so it must be captured right
  // away even if we hold off on actually showing the banner for it.
  function initInstallPrompt(consentResolved) {
    const INSTALL_DISMISS_KEY = 'rxplained:install-dismissed';
    const banner = document.getElementById('install-banner');
    const text = document.getElementById('install-banner-text');
    const actionBtn = document.getElementById('install-banner-action');
    const dismissBtn = document.getElementById('install-banner-dismiss');

    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (isStandalone) return; // already installed — nothing to prompt

    let dismissed = false;
    try { dismissed = !!localStorage.getItem(INSTALL_DISMISS_KEY); } catch (err) { /* private-browsing quota — treat as not dismissed */ }
    if (dismissed) return;

    const showBanner = () => {
      banner.classList.remove('hidden');
    };
    const hideBanner = () => {
      banner.classList.add('hidden');
    };
    const dismiss = () => {
      try { localStorage.setItem(INSTALL_DISMISS_KEY, '1'); } catch (err) { /* app still works without persistence */ }
      hideBanner();
    };
    dismissBtn.addEventListener('click', dismiss);

    let readyToShow = false;
    let consentAnswered = false;
    const maybeShow = () => {
      if (readyToShow && consentAnswered) showBanner();
    };
    consentResolved.then(() => {
      consentAnswered = true;
      maybeShow();
    });

    // iOS never fires beforeinstallprompt and has no programmatic install trigger —
    // "Add to Home Screen" only exists in the share sheet. Show instructions instead
    // of a button that would do nothing.
    // iPadOS since iOS 13 reports as desktop Mac Safari in the UA string (no "iPad" in
    // it at all), so that alone isn't enough — platform === 'MacIntel' + touch points is
    // the standard follow-up check, but vendor narrows it to actually-Apple devices too
    // (some non-Apple environments report MacIntel without being one).
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1 && /apple/i.test(navigator.vendor || ''));
    if (isIOS) {
      text.textContent = 'Install RxPlained: tap Share, then "Add to Home Screen."';
      actionBtn.classList.add('hidden');
      readyToShow = true;
      maybeShow();
      return;
    }

    let deferredPrompt = null;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      readyToShow = true;
      maybeShow();
    });

    actionBtn.addEventListener('click', async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      deferredPrompt = null;
      hideBanner();
    });

    window.addEventListener('appinstalled', () => {
      hideBanner();
      try { localStorage.setItem(INSTALL_DISMISS_KEY, '1'); } catch (err) { /* not critical */ }
    });
  }
  initInstallPrompt(initConsentBanner());

  // Sequencing guarantee: data-dependent features start exactly once, here, and only after
  // res.json() has resolved with the complete, fully-parsed array — so there is no path where a
  // term lookup can run before the list is fully loaded. Keep fetch → parse → setData in one place.
  const app = new RxPlainedApp();
  app.heartPath = HEART_PATH;
  window.app = app;
  fetch(`${BASE}data/terms.json`)
    .then((res) => res.json())
    .then((terms) => {
      if (!Array.isArray(terms) || terms.length === 0) throw new Error('terms.json returned no usable data');
      app.setData(terms);
    })
    .catch((err) => {
      app.rejectReady(err);
      const list = document.getElementById('terms-container');
      if (list) list.innerHTML = "<li><p>Couldn't load the dictionary right now. Try refreshing.</p></li>";
      else app.showToast("Couldn't load the dictionary right now. Try refreshing.", true);
      console.error('Failed to load terms.json', err);
    });
})();
