#!/usr/bin/env python3
"""Does each blog post's hero image illustrate what the post actually recommends?

Why this exists (2026-12-05)
----------------------------
Three posts carried a hero image of a game the post no longer recommends at all:

    best-browser-games-2026          hero Agar.io,  body mentions Agar.io  0 times
    best-unblocked-io-games-school   hero Agar.io,  body mentions Agar.io  0 times
    best-multiplayer-browser-games   hero Paper.io, body mentions Paper.io 0 times

A fourth was flagged in the same review and is NOT a defect:

    what-are-io-games                hero Agar.io,  body mentions Agar.io 11 times
                                     and has a section titled "The Original
                                     IO Game: Agar.io"

So the naive rule "no Agar.io hero if Agar.io was removed from the list" would
have broken a correct page. The rule that actually holds is about the HERO
SUBJECT matching the BODY, not about any particular game name.

What is asserted
----------------
For every post that has a hero image, the game the hero depicts must be named
somewhere in the body. Naming is judged on the hero's own filename stem, which
is how this site names art (`slope.74978f36c654.png` -> `slope`). Misses are
reported, not the whole post re-read.

A hero whose subject appears only in the body text is acceptable: that is a post
discussing the game. A hero whose subject appears nowhere is an illustration of
something the reader will not find — the defect this file exists to catch.

Exit 0 = every hero depicts something the post discusses.
Exit 1 = at least one hero is orphaned; print the post and the mismatch.
Exit 2 = could not measure (no posts found / wrong directory).

Usage:
  check_hero_matches_body.py
  check_hero_matches_body.py --src DIR
"""
from __future__ import annotations

import argparse
import glob
import os
import re
import sys

HERO = re.compile(r'<img src="/imgs/fgame/h/([a-z0-9-]+)\.[0-9a-f]+\.(?:png|jpg)"' 
                  r'[^>]*alt="([^"]*)"', re.I)
PICTURE_END = "</picture>"

# Art stems are not game names. These map a filename stem to the token that
# actually appears in prose, or to "" when the stem needs no separate check
# because the alt text is the reliable label (checked instead).
STEM_ALIASES = {
    "agar-io": ["agar.io", "agar"],
    "paper-io": ["paper.io", "paper"],
    "1v1lol": ["1v1.lol", "1v1lol"],
    "gun-mayhem": ["gun mayhem"],
    "age-of-war": ["age of war"],
    "run-3": ["run 3"],
    "basket-random": ["basket random"],
    "cut-the-rope": ["cut the rope"],
    "slither-io": ["slither.io", "slither"],
    "shell-shockers": ["shell shockers"],
    "smash-karts": ["smash karts"],
    "stickman-hook": ["stickman hook"],
    "crossy-road": ["crossy road"],
    "basketball-stars": ["basketball stars"],
    "geometry-dash": ["geometry dash"],
    "doodlejump": ["doodle jump"],
    "tic-tac-toe-io": ["tic tac toe"],
    "big-tower": ["big tower"],
    "drift-hunters": ["drift hunters"],
    "head-soccer": ["head soccer"],
    "head-basketball": ["head basketball"],
    "2048": ["2048"],
    "slope": ["slope"],
}


def norm(text: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9. ]", " ", text.lower()).split())


def tokens_for(stem: str, alt: str) -> list[str]:
    """What strings would prove this hero's subject is discussed.

    DELIBERATELY derived from the filename stem only, never from the alt text.

    The first version of this check fell back to the alt's first clause when a
    stem had no alias. Its own negative control caught the hole: reverting
    `slope.png` to `agar-io.png` while leaving alt="Slope — 3D tunnel runner"
    in place made the check PASS, because it found the word "slope" in the alt
    it was supposed to be validating. The alt is part of the same hero block as
    the image, so using it as evidence is self-certification.

    The stem is the only field the renderer cannot restate: it names an actual
    file in public/imgs/fgame/h/, so it says what the picture IS.
    """
    if stem in STEM_ALIASES:
        return STEM_ALIASES[stem]
    return [stem.replace("-", " ")]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="src/content/blog", help="blog source dir")
    a = ap.parse_args()

    posts = sorted(glob.glob(os.path.join(a.src, "*.html")))
    if not posts:
        print(f"no posts under {a.src} — wrong directory?", file=sys.stderr)
        return 2

    misses = []
    checked = 0
    for path in posts:
        body = open(path, encoding="utf-8").read()
        m = HERO.search(body)
        if not m:
            continue  # a post with no hero image has nothing to check here
        stem, alt = m.group(1), m.group(2)
        after = body[body.find(PICTURE_END) + len(PICTURE_END):] \
            if PICTURE_END in body else body
        hay = norm(after)
        needles = tokens_for(stem, alt)
        checked += 1
        if not any(n and n in hay for n in needles):
            misses.append((os.path.basename(path), stem, alt, needles))

    print(f"posts scanned: {len(posts)} | with a hero: {checked}")
    if misses:
        print(f"\nORPHANED HERO IMAGES: {len(misses)} — the hero depicts a game")
        print("the post never discusses, so the illustration promises content")
        print("the reader will not find there:")
        for name, stem, alt, needles in misses:
            print(f"  {name}")
            print(f"    hero   : {stem}  (alt {alt!r})")
            print(f"    looked for any of {needles} in the body — none present")
        return 1
    print("every hero image depicts a game its post discusses")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())