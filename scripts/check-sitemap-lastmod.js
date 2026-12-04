#!/usr/bin/env node
/**
 * Assert every sitemap <lastmod> is consistent with the page it describes.
 *
 * Why this exists (2026-12-05): the apex sitemap carried hand-typed lastmod
 * values from `config.js` (`isoUpdated || isoDate`). Measured against real git
 * history, 9 of the 10 blog URLs under-claimed their last change -- the worst by
 * 102 days: /blog/what-are-io-games advertised 2026-07-27 while the file last
 * changed 2026-11-06. Separately /blog/ and /fgame/2-player-games advertised
 * 2026-12-04 (the build date) when both files last changed 2026-11-04.
 *
 * Both directions are one defect: the published date was not derived from the
 * thing it claims to describe. Nothing caught it, because a literal in a config
 * file cannot fail and the sitemap was never read back against git.
 *
 * Checks, and why each is shaped the way it is:
 *
 *   A. lastmod must not be OLDER than the file's real last change. This is the
 *      one that matters -- under-claiming tells a crawler "nothing changed"
 *      about a page that did change, which is the whole point of lastmod.
 *   B. lastmod must not exceed max(git date, isoUpdated). The hand-written
 *      isoUpdated is allowed to win, because an editor may re-review a page
 *      without touching the file; build.js takes the same max(), so the checker
 *      asserts the builder's rule instead of inventing a stricter one.
 *   C. Every sitemap URL must resolve to a known source. A checker that skips
 *      what it cannot resolve reports green on exactly the pages it failed to
 *      understand.
 *
 * Deliberately NOT checked: genre and game pages. Their lastmod is
 * `latestGameDate` by design (the newest game's date), not their own file's
 * date -- see build.js. They are excluded rather than forced into a false fail.
 *
 * Runs on node, not python: Cloudflare Pages runs `npm run build` and node is
 * guaranteed present there, while python3 is not. A check that can fail the
 * production build must not depend on a runtime the build image may lack.
 *
 * WHY IT REFUSES TO CHECK IN A SHALLOW CLONE
 * Cloudflare Pages checks out with --depth 1. There, `git log -1 -- <path>`
 * succeeds for every path and returns the tip commit's date, so *every*
 * lastmod looks older than its "real" change and the gate would fail on every
 * deployment -- blocking production over a measurement artefact. Found by
 * running the gate inside a depth-1 clone before wiring it to the build.
 *
 * So this script asks the same question gen-lastmod.js asks: is the history
 * actually here? If not, it cannot verify anything and says so, exiting 3
 * ("could not measure") rather than 1 ("measured, and it is wrong"). The build
 * gate treats 3 as a skip; CI can treat 3 as a failure if it ever runs outside
 * a shallow checkout and still gets 3.
 *
 * USAGE
 *   node scripts/check-sitemap-lastmod.js            # check dist/sitemap.xml
 *   node scripts/check-sitemap-lastmod.js --xml P    # check a specific file
 *
 * Exit 0 = consistent. Exit 1 = disagreement. Exit 2 = input unreadable.
 * Exit 3 = history truncated, nothing could be verified (not a failure).
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const SITEMAP = path.join(ROOT, "dist", "sitemap.xml");
const SRC = path.join(ROOT, "src", "content");

// Index pages are the only three whose URL is not /<path>.html.
const SPECIAL = {
  "": "src/content/index.html",
  "blog/": "src/content/blog/index.html",
};

function historyIsComplete() {
  try {
    return execSync("git rev-parse --is-shallow-repository", {
      cwd: ROOT, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"],
    }).trim() === "false";
  } catch {
    return false;
  }
}

function gitDate(rel) {
  try {
    const out = execSync(
      `git log -1 --format=%ad --date=short -- ${JSON.stringify(rel)}`,
      { cwd: ROOT, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }
    ).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--xml");
  const file = i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : SITEMAP;

  let xml;
  try {
    xml = fs.readFileSync(file, "utf8");
  } catch (err) {
    console.error(`cannot read ${file}: ${err.message}`);
    return 2;
  }

  const pairs = [...xml.matchAll(/<loc>(.*?)<\/loc>\s*<lastmod>(.*?)<\/lastmod>/gs)]
    .map((m) => [m[1].trim(), m[2].trim()]);
  if (!pairs.length) {
    console.error(`no <loc>/<lastmod> pairs in ${file}`);
    return 2;
  }

  // Without complete history `git log -1 -- <path>` returns the tip date for
  // every path, so every comparison below would be a false "older". Refuse to
  // measure rather than fail the build on an artefact.
  if (!historyIsComplete()) {
    console.log(
      "history is truncated (shallow clone) — cannot verify lastmod against git; " +
      "skipping. This is not a pass: run this check in a full checkout."
    );
    return 3;
  }

  const { blogPosts } = require("./config.js");
  const iso = new Map();
  for (const p of blogPosts) if (p.isoUpdated) iso.set(p.slug, p.isoUpdated);

  const failures = [];
  let checked = 0;
  let skipped = 0;

  for (const [url, claimed] of pairs) {
    const rel = url.replace("https://poki2.online/", "");
    if (rel.startsWith("fgame/")) {
      skipped++; // latestGameDate by design
      continue;
    }
    const src = SPECIAL[rel] || `src/content/${rel}.html`;
    const real = gitDate(src);
    if (!real) {
      failures.push(`${rel}: no git date for ${src} — cannot verify`);
      continue;
    }
    checked++;

    const slug = rel.startsWith("blog/") ? rel.slice("blog/".length) : "";
    const bump = iso.get(slug) || "";
    const expected = bump && bump > real ? bump : real;

    if (claimed < real) {
      failures.push(
        `${rel}: lastmod ${claimed} is OLDER than the file's last change ` +
        `${real} (${src})`
      );
    } else if (claimed > expected) {
      failures.push(
        `${rel}: lastmod ${claimed} is NEWER than max(git ${real}, ` +
        `isoUpdated ${bump || "-"}) = ${expected}`
      );
    }
  }

  console.log(
    `sitemap urls: ${pairs.length}  checked against git: ${checked}  ` +
    `skipped (genre/game, latestGameDate by design): ${skipped}`
  );
  if (failures.length) {
    console.log("\nLASTMOD DISAGREES WITH ITS SOURCE:");
    for (const f of failures) console.log(`  - ${f}`);
    return 1;
  }
  console.log("every checked lastmod is consistent with its source");
  return 0;
}

process.exit(main());