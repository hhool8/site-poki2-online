#!/usr/bin/env node
/**
 * Assert the committed data/lastmod.json agrees with real git history for
 * EVERY content file, not just the ones the sitemap advertises.
 *
 * WHY THIS EXISTS (2026-12-05)
 * Two separate things have to be true for a sitemap <lastmod> to be honest:
 *
 *   1. the map itself is right, and
 *   2. the map that got deployed is the right one.
 *
 * scripts/check-sitemap-lastmod.js verifies (1) for the 12 URLs the sitemap
 * carries. It cannot verify anything about the other 17 blog posts, and it
 * cannot see (2) at all.
 *
 * What actually broke: `npm run build` runs gen-lastmod.js first. That script
 * derives each entry from `git log -1 -- <file>`, which only works for files
 * that are already committed. Building before committing therefore recorded
 * the PREVIOUS dates for nine edited posts, the build printed "every checked
 * lastmod is consistent with its source" (true — against the then-current git
 * state), and the stale map was then pushed. Cloudflare Pages builds from a
 * shallow clone and gen-lastmod.js keeps committed values there by design, so
 * the stale dates reached production and were served to Google.
 *
 * A gate cannot catch "you had not committed yet" while you are committing.
 * What it CAN catch, and what this does, is the consequence: the committed map
 * disagreeing with the committed history. That runs cleanly right before push.
 *
 * Two directions, both defects:
 *   - map OLDER than git  -> tells a crawler nothing changed. Hides the edit.
 *   - map NEWER than git  -> claims freshness the file does not have.
 *
 * Deliberately checks every blog/legal/content source, not only sitemap URLs:
 * the map feeds build.js's pages[] path too, so a stale entry there is one
 * release away from being published even when the page is out of scope.
 *
 * Exit 0 = every entry agrees. Exit 1 = disagreement. Exit 2 = unreadable.
 * Exit 3 = history truncated (shallow clone), nothing verified — not a failure.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const MAP_FILE = path.join(ROOT, "data", "lastmod.json");
const SRC = path.join(ROOT, "src", "content");

function git(args) {
  return execSync(`git ${args}`, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "ignore"],
  }).trim();
}

/** Same question gen-lastmod.js asks: is the history actually present? */
function historyIsComplete() {
  try {
    const shallow = git("rev-parse --is-shallow-repository");
    if (shallow === "true") return false;
    const count = parseInt(git("rev-list --count HEAD"), 10);
    return Number.isFinite(count) && count > 1;
  } catch {
    return false;
  }
}

function main() {
  if (!historyIsComplete()) {
    console.log("SKIP: history truncated (shallow clone) — cannot verify");
    return 3;
  }
  if (!fs.existsSync(MAP_FILE)) {
    console.error(`missing ${path.relative(ROOT, MAP_FILE)}`);
    return 2;
  }

  const map = JSON.parse(fs.readFileSync(MAP_FILE, "utf8"));
  const keys = Object.keys(map).filter((k) => k.startsWith("src/content/"));
  const problems = [];
  let checked = 0;

  for (const rel of keys) {
    if (!fs.existsSync(path.join(ROOT, rel))) continue; // stale key, reported below
    let real;
    try {
      real = git(`log -1 --format=%cs -- ${JSON.stringify(rel)}`);
    } catch {
      real = "";
    }
    if (!real) continue;
    checked++;
    const claimed = map[rel];
    if (claimed !== real) {
      problems.push(
        `${rel}: map says ${claimed}, git says ${real} ` +
          (claimed < real ? "(UNDER-claims — hides the edit)" : "(OVER-claims)")
      );
    }
  }

  const missingFiles = keys.filter((k) => !fs.existsSync(path.join(ROOT, k)));

  console.log(`entries checked: ${checked} / ${keys.length}`);
  if (missingFiles.length) {
    console.log(`entries pointing at files that no longer exist: ${missingFiles.length}`);
    for (const m of missingFiles.slice(0, 5)) console.log(`  - ${m}`);
  }
  if (problems.length) {
    console.log("\nLASTMOD MAP DISAGREES WITH GIT:");
    for (const p of problems) console.log(`  - ${p}`);
    console.log(
      "\nRun `node scripts/gen-lastmod.js` AFTER committing content changes, " +
        "then commit the map as a follow-up. Two commits is the intended flow: " +
        "a map cannot record the commit it is part of."
    );
    return 1;
  }
  console.log("every committed lastmod agrees with git history");
  return 0;
}

process.exit(main());