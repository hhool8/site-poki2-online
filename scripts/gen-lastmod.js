// Generates data/lastmod.json — a committed map of source file -> last git
// commit date (YYYY-MM-DD), used by build.js for sitemap <lastmod>.
//
// Why a committed map instead of live `git log` at build time:
// Cloudflare Pages builds from a shallow clone, so `git log -- <file>`
// returns nothing for files not touched by the newest commit and the sitemap
// falls back to the build date. That made lastmod jump to "today" on every
// deploy for unchanged pages (homepage, legal pages, blog index), which
// erodes Google's trust in the signal.
//
// Rules:
//   - history is COMPLETE (full clone) -> git date, else keep committed value
//   - history is TRUNCATED (shallow)   -> always keep the committed value
//   - no git, no existing value        -> fall back to today
// The file is only rewritten when something actually changes, so it stays
// stable across builds.
//
// WHY THE SHALLOW CHECK EXISTS (2026-12-05)
// The paragraph above used to be wrong about its own mechanism. `git log -1 --
// <path>` in a shallow clone does NOT fail -- it succeeds and returns the date
// of the single commit it can see, i.e. the tip. So "git date unavailable ->
// keep committed value" was unreachable code: the `git` branch always won, and
// every build rewrote the whole map to the tip date. Reproduced by cloning with
// --depth 1 and running this script: 131 of 131 entries came out as the tip
// date, and the counter printed `kept 0`.
//
// Measured damage in the committed map at 6b5b7a5: 104 of 132 entries
// disagreed with real history (90 newer, i.e. over-claiming freshness; 14
// older, i.e. hiding real changes). Because blog sitemap URLs did not read
// this map at the time, the pollution had not reached the sitemap yet -- but
// build.js's `pages[]` path does read it, so it was one release away.
//
// A shallow checkout cannot tell "unchanged since the tip" from "changed at the
// tip". Rather than guess, trust git only when the history is actually present.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC_CONTENT = path.join(ROOT, 'src', 'content');
const MAP_FILE = path.join(ROOT, 'data', 'lastmod.json');

function today() {
  return new Date().toISOString().split('T')[0];
}

function run(cmd) {
  return execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
}

// Shallow repositories report depth on the commit object; `--is-shallow-repository`
// is the supported query and also returns true for a repo with a grafted history.
function historyIsComplete() {
  try {
    return run('git rev-parse --is-shallow-repository') === 'false';
  } catch {
    return false; // no git at all -> treat as incomplete, prefer committed values
  }
}

function gitDate(relPath, complete) {
  if (!complete) return null;
  try {
    const out = run(`git log -1 --format=%ad --date=short -- ${JSON.stringify(relPath)}`);
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

function walkHtml(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir)) {
    const p = path.join(dir, entry);
    const st = fs.statSync(p);
    if (st.isDirectory()) walkHtml(p, out);
    else if (entry.endsWith('.html')) out.push(p);
  }
  return out;
}

let existing = {};
if (fs.existsSync(MAP_FILE)) {
  try { existing = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8')); } catch { existing = {}; }
}

const next = {};
const complete = historyIsComplete();
let fromGit = 0, kept = 0, fallback = 0;
for (const abs of walkHtml(SRC_CONTENT)) {
  const rel = path.relative(ROOT, abs).split(path.sep).join('/');
  const g = gitDate(rel, complete);
  if (g) { next[rel] = g; fromGit++; }
  else if (existing[rel]) { next[rel] = existing[rel]; kept++; }
  else { next[rel] = today(); fallback++; }
}

const sorted = {};
for (const k of Object.keys(next).sort()) sorted[k] = next[k];
const serialized = JSON.stringify(sorted, null, 2) + '\n';
const changed = !fs.existsSync(MAP_FILE) || fs.readFileSync(MAP_FILE, 'utf8') !== serialized;
if (changed) {
  fs.mkdirSync(path.dirname(MAP_FILE), { recursive: true });
  fs.writeFileSync(MAP_FILE, serialized, 'utf8');
}
const mode = complete ? 'full history' : 'shallow/absent git -> committed values kept';
console.log(`lastmod map: ${Object.keys(sorted).length} files (${mode}; git ${fromGit}, kept ${kept}, fallback ${fallback})${changed ? ' — updated' : ' — unchanged'}`);
