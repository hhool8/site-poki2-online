#!/usr/bin/env node
/**
 * Guard: every executable inline <script> in dist/ must actually parse.
 *
 * Background. A template-literal escape bug (`\/` inside a JS string template
 * collapsing to `/`) turned `replace(/\/+$/, '')` into a `//` line comment,
 * which silently killed the whole navigation script. The build stayed green,
 * the page still rendered, and the only symptom was a hamburger button that
 * did nothing on mobile. That is precisely the class of defect a build must
 * catch, so this check parses each inline script instead of trusting the build.
 *
 * JSON-LD / application-json blocks are data, not code, and are skipped by
 * MIME type rather than by guessing at content.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIST = path.join(__dirname, '..', 'dist');
const DATA_TYPES = /application\/(ld\+json|json)/i;

function collectHtmlFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectHtmlFiles(full));
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

function stripComments(html) {
  return html.replace(/<!--[\s\S]*?-->/g, '');
}

function executableScripts(html) {
  const clean = stripComments(html);
  const out = [];
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(clean))) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;           // external
    if (DATA_TYPES.test(attrs)) continue;              // data block
    const body = m[2];
    if (!body.trim()) continue;
    // Speculation Rules and other data blocks are sometimes emitted without a
    // type attribute, so they cannot be excluded by MIME alone. A block that is
    // valid JSON is data, not code: warn-free skip. This is a positive test —
    // an unparseable JS block still fails below.
    try { JSON.parse(body); continue; } catch (_) { /* not JSON: treat as code */ }
    out.push(body);
  }
  return out;
}

function main() {
  if (!fs.existsSync(DIST)) {
    console.error('inline-script-guard: dist/ not found — run the build first.');
    process.exit(2);
  }
  const files = collectHtmlFiles(DIST);
  const failures = [];
  let checked = 0;

  for (const file of files) {
    const html = fs.readFileSync(file, 'utf8');
    for (const [i, code] of executableScripts(html).entries()) {
      checked++;
      try {
        new vm.Script(code);
      } catch (err) {
        const rel = path.relative(DIST, file);
        const firstLine = code.split('\n').find(l => l.trim()) || '';
        failures.push(`${rel} [script #${i}]: ${err.message} — first line: ${firstLine.trim().slice(0, 90)}`);
      }
    }
  }

  if (failures.length) {
    console.error(`inline-script-guard: ${failures.length} unparseable inline script(s) across ${files.length} page(s)`);
    for (const f of failures.slice(0, 20)) console.error('  ' + f);
    process.exit(1);
  }
  console.log(`inline-script-guard: ${checked} inline script(s) across ${files.length} page(s) all parse`);
}

main();