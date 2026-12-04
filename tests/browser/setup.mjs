// Builds the sites the browser suites run against, in tests/browser/.site (git-ignored, never served):
//   current/          this working tree as it would be served (run `npm run build` first)
//   v60/ ... v64/     earlier releases, from git, for the upgrade and offline suites
// In every copy each Redacted answer is replaced by an invented word of the same length (the same word
// for the same term in every release), so no suite reads, needs or prints a real answer.
//   node tests/browser/setup.mjs
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const OUT = join(HERE, '.site');
export const RELEASES = { v60: 'b759809', v61: '7da14c7', v62: 'e780529', v63: '86e4dd5', v64: '886ac94' };
// Not served, or not part of the site.
const SKIP = new Set(['.git', '.claude', 'node_modules', 'private', 'tests', 'scripts', 'src']);

// Letters only from this set, so the suites' "absent" letters (Z, Q, X, J, V, K, W, Y) never appear.
const LETTERS = 'ABCDEFGHILMNOPRSTU';
function invent(key, length, taken) {
  for (let salt = 0; ; salt++) {
    const bytes = createHash('sha256').update(`${key}:${salt}`).digest();
    const word = Array.from({ length }, (_, i) => LETTERS[bytes[i] % LETTERS.length]).join('');
    if (!taken.has(word)) return word;
  }
}

function fixPuzzles(site, real) {
  const file = join(site, 'data', 'puzzles.json');
  if (!existsSync(file)) return 0;
  const data = JSON.parse(readFileSync(file, 'utf8'));
  for (const p of data.puzzles) {
    const length = Buffer.from(p.answer, 'base64').toString('utf8').length;
    p.answer = Buffer.from(invent(p.termId, length, real)).toString('base64');
  }
  writeFileSync(file, JSON.stringify(data));
  return data.puzzles.length;
}

// Every real answer in any release, so an invented word is never one of them.
function realAnswers(sites) {
  const all = new Set();
  for (const site of sites) {
    const file = join(site, 'data', 'puzzles.json');
    if (!existsSync(file)) continue;
    for (const p of JSON.parse(readFileSync(file, 'utf8')).puzzles) all.add(Buffer.from(p.answer, 'base64').toString('utf8'));
  }
  return all;
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const current = join(OUT, 'current');
mkdirSync(current);
for (const name of readdirSync(REPO)) {
  if (SKIP.has(name) || name.endsWith('.md')) continue;
  cpSync(join(REPO, name), join(current, name), { recursive: true });
}
const sites = [current];
for (const [name, sha] of Object.entries(RELEASES)) {
  const dir = join(OUT, name);
  mkdirSync(dir);
  execFileSync('sh', ['-c', 'git -C "$1" archive "$2" | tar -x -C "$3"', 'sh', REPO, sha, dir]);
  sites.push(dir);
}
const real = realAnswers(sites);
for (const site of sites) console.log(`${site.slice(REPO.length + 1)}: ${fixPuzzles(site, real)} puzzles, answers invented`);
