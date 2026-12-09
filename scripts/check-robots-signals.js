#!/usr/bin/env node
/**
 * Guard: every crawler that may collect content must be given a content policy.
 *
 * WHY THIS EXISTS
 * robots.txt on this site is structured, not flat: each crawler that matters
 * (Googlebot, Bingbot, the AI search fetchers) has its own group. RFC 9309
 * section 2.2.1 is explicit that a crawler obeys the merged rules of the groups
 * whose user-agent line matches its product token, and falls back to the "*"
 * group only when no named group matches:
 *
 *   "If there is more than one group matching the user-agent, the matching
 *    groups' rules MUST be combined into one group"
 *   "If no matching group exists, crawlers MUST obey the group with a
 *    user-agent line with the '*' value, if present."
 *
 * So a single Content-Signal written inside "User-agent: *" reaches only the
 * crawlers that have no named group of their own — which on this file is none
 * of the ones the policy is about. Declaring the signal once and believing it
 * covers Googlebot is a silent no-op: nothing 404s, nothing errors, the
 * directive is simply never read.
 *
 * A guard is needed rather than a comment because the failure mode is an
 * omission. Adding a group is the normal way this file grows, and the new group
 * inherits nothing. This checks the shape of the file, not a fixed list of
 * crawler names, so a group added later is covered the day it is written.
 *
 * THE INVARIANT
 *   1. Every group that can still collect content carries exactly one
 *      Content-Signal line.
 *   2. Every signal value is one the policy defines: yes/no for search,
 *      ai-input and ai-train; immediate/reference/full for use. An unrecognised
 *      value expresses nothing (policy clause (c)), which is worse than silence
 *      because it looks like a decision.
 *   3. Groups that disallow everything are exempt: "Disallow: /" removes every
 *      path from the crawlable set, so no content is collected and no use
 *      preference applies. Carrying a signal there would imply a distinction
 *      that does not exist.
 *
 * USAGE
 *   node scripts/check-robots-signals.js                       # public/robots.txt
 *   node scripts/check-robots-signals.js <path>                # any robots.txt
 *
 * Exit 1 on any violation, naming the group.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DEFAULT_FILE = path.join(ROOT, 'public', 'robots.txt');

// The one policy this site states. Kept as a set of keys/values the policy
// defines, not as a hardcoded whole-string match, so the failure message can
// say which field is wrong instead of only "not equal".
const SIGNAL_KEYS = new Set(['search', 'ai-input', 'ai-train']);
const USE_KEY = 'use';
const YES_NO = new Set(['yes', 'no']);
const USE_LEVELS = new Set(['immediate', 'reference', 'full']);

/**
 * Parse robots.txt into groups.
 *
 * Consecutive User-agent lines share one group (a crawler list), and the
 * directives that follow belong to it until the next User-agent that starts a
 * new group. Comment text after "#" is not directive text. Records outside the
 * RFC 9309 four (allow, disallow, user-agent, sitemap) are kept so the caller
 * can find them, but only Content-Signal is validated here.
 */
function parseGroups(text) {
  const groups = [];
  let current = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;

    const colon = line.indexOf(':');
    if (colon === -1) continue; // junk line, ignored by every parser

    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (name === 'user-agent') {
      // A User-agent line after rules begins a new group; after another
      // User-agent it extends the agent list of the current one.
      if (!current || current.directives.length > 0) {
        current = { agents: [], directives: [] };
        groups.push(current);
      }
      current.agents.push(value);
      continue;
    }

    if (!current) continue; // directive before any group: no group to hold it
    current.directives.push({ name, value });
  }

  return groups;
}

/** True when the group leaves nothing crawlable: bare "Disallow: /", no Allow. */
function blocksEverything(group) {
  const hasBareDisallowAll = group.directives.some(
    (d) => d.name === 'disallow' && d.value === '/'
  );
  const hasAllow = group.directives.some((d) => d.name === 'allow');
  return hasBareDisallowAll && !hasAllow;
}

/** Validate one Content-Signal value; returns a problem string or null. */
function checkSignalValue(value) {
  const parts = value.split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return 'empty value';

  const seen = new Set();
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) {
      // "/path ai-train=yes" scoping is valid per the policy but this site
      // states one policy for all crawlable paths; a per-path signal here
      // would mean the file now has two policies and needs a decision, not a
      // quiet pass.
      return `"${part}" is not key=value (per-path scoping is not used on this site)`;
    }
    const key = part.slice(0, eq).trim().toLowerCase();
    const val = part.slice(eq + 1).trim().toLowerCase();

    if (key === USE_KEY) {
      if (!USE_LEVELS.has(val)) return `use="${val}" is not immediate/reference/full`;
    } else if (SIGNAL_KEYS.has(key)) {
      if (!YES_NO.has(val)) return `${key}="${val}" is not yes/no`;
    } else {
      return `unknown signal "${key}"`;
    }

    if (seen.has(key)) return `signal "${key}" repeated`;
    seen.add(key);
  }

  if (!seen.size) return 'no recognised signal';
  return null;
}

function main() {
  const file = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_FILE;
  const label = path.relative(ROOT, file) || file;

  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    console.error(`[content-signal] cannot read ${file}: ${err.message}`);
    process.exit(1);
  }

  const groups = parseGroups(text);
  if (!groups.length) {
    console.error(`[content-signal] ${label}: no User-agent groups found`);
    process.exit(1);
  }

  const problems = [];
  let checked = 0;
  let exempt = 0;

  for (const group of groups) {
    const who = group.agents.join(', ');

    if (blocksEverything(group)) {
      exempt += 1; // blocked group, no signal required
      const strays = group.directives.filter((d) => d.name === 'content-signal');
      if (strays.length) {
        problems.push(
          `${who}: carries Content-Signal but "Disallow: /" collects nothing — drop the signal or the block`
        );
      }
      continue;
    }

    const signals = group.directives.filter((d) => d.name === 'content-signal');
    if (!signals.length) {
      const why = group.agents.includes('*')
        ? 'the wildcard group carries no signal, so crawlers with no named group get no policy'
        : 'a named group does not inherit "*" — repeat the signal here';
      problems.push(`${who}: no Content-Signal (${why})`);
      continue;
    }
    if (signals.length > 1) {
      problems.push(`${who}: ${signals.length} Content-Signal lines, expected 1`);
      continue;
    }

    const bad = checkSignalValue(signals[0].value);
    if (bad) {
      problems.push(`${who}: Content-Signal "${signals[0].value}" — ${bad}`);
      continue;
    }

    checked += 1;
  }

  if (problems.length) {
    console.error(`[content-signal] ${label}: content policy is not applied consistently`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }

  console.log(
    `[content-signal] ${label}: ${checked} crawlable group(s) carry a valid signal, ${exempt} blocked group(s) exempt`
  );
}

if (require.main === module) main();

module.exports = { parseGroups, blocksEverything, checkSignalValue };