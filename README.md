[![make.fun · best-spot-the-difference-game-20261216-0400](https://make.fun/badge/best-spot-the-difference-game-20261216-0400.svg)](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400?utm_source=github&utm_medium=readme&utm_campaign=best-spot-the-difference-game-20261216-0400)
[![make.fun rank](https://make.fun/badge/best-spot-the-difference-game-20261216-0400/Souravjr0/twin-worlds-spot-difference/rank.svg)](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-spot-the-difference-game-20261216-0400)
[![make.fun reward](https://make.fun/badge/best-spot-the-difference-game-20261216-0400/Souravjr0/twin-worlds-spot-difference/reward.svg)](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400?utm_source=github&utm_medium=readme&utm_campaign=best-spot-the-difference-game-20261216-0400)

# Divergence — Twin Worlds · The Difference Engine

**Two worlds. Twelve quiet changes.**

A spot-the-difference game where nothing is a static picture. Every scene is
painted fresh in your browser by a seeded procedural engine — a neon Tokyo
alley after midnight, a deep-sea coral cathedral, a Mughal miniature garden,
a retro arcade, a monsoon Mumbai street, an orbital garden aboard a space
station — each composed of 80–180 layered, hand-coded elements: signage,
creatures with expressions, weather, reflections, film grain.

Then the **Echo World** shifts. A typed difference generator applies changes
you have to hunt by kind, not just by eye:

- things **vanish** or **appear** from nowhere
- colours, sizes and rotations change
- signs **mirror** and read backwards
- counts change (lanterns, bubbles, high scores, laundry…)
- objects **swap places**, patterns alter, faces change expression
- light and shadow shift — and sometimes **only the reflection** changes

The case file declares which kinds of divergence are in play. Where they hide
is up to your eye.

## Modes

- **Campaign** — 12 levels across the six worlds, rising difficulty, unlocks,
  three-star ratings
- **Blitz** — a 60-second chain: clear a world, gain time, next world
- **Zen** — untimed, no penalties
- **Daily Seed** — one deterministic puzzle per day, identical for everyone
- **Duel** — two players, one screen: Player 1 claims on the Prime World
  (click or WASD + F), Player 2 on the Echo (click or arrows + Enter)

## Mechanics

Combo streak multiplier with rising pentatonic find chimes, misclick penalty
with screen shake, limited region-pulse hints with progressive cost, a
magnifier lens that enlarges **both** worlds at once, particle bursts, score
floaters, achievements, persistent progress and settings, full keyboard play
with crosshairs, aria labels and reduced-motion support, and a fully
synthesized WebAudio soundscape (per-world ambient pads, no audio files).

## Run it

Open `game/index.html` in any modern browser — it works offline, from
`file://` or any static host, with zero network requests and zero external
assets. Or serve the folder with any static file server.

Deterministic screenshot states (used for the entry screenshots):
`game/index.html?shot=menu`, `?shot=play`, `?shot=duel`, `?shot=complete`
(add `&seed=N` to vary). These are real game states rendered by the game's
own code from fixed seeds.

## Hand-in

`node main.ts` (Node 22+, standard library only) copies `game/` and
`screenshots/` to `MAKEFUN_OUTPUT_DIR` (default `/output`) and writes
`dossier.json` via the vendored library in `vendor/`. It exits 0 on success
and prints every problem if the dossier builder refuses the entry.

## Architecture

Plain static files, classic scripts (so `file://` works), no build step:

- `game/js/rng.js` — deterministic seeded RNG
- `game/js/easing.js` — cubic-bezier solver + back/elastic/bounce tweens
- `game/js/storage.js` — progress, settings, achievements (localStorage)
- `game/js/audio.js` — synthesized sound design and ambient pads
- `game/js/particles.js` — bursts, floaters, ceremony confetti
- `game/js/scenes.js` — the procedural scene engine and six worlds
- `game/js/differences.js` — the typed difference generator
- `game/js/ui.js` — menu, HUD, case file, toasts, ceremony card
- `game/js/main.js` — game controller, modes, input, render loop

Static scene plates are pre-rendered to offscreen canvases; each frame only
markers, particles, hint pulses, crosshairs and the lens are redrawn.

MIT licensed — see `LICENSE`.

Entered on [make.fun](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400) for the "Make the best spot the difference game" bounty ($100 in USDC).
