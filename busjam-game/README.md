# Depot Dash — bus-jam puzzle prototype

A playable web prototype of the "Bus Traffic Fever" style sort puzzle:
tap buses to free them from a jam, park them, and board the colour-matched
passenger queue before you run out of parking slots.

Runs in any modern browser, including Safari on iPhone. No build step.

## Play it

```
cd busjam-game
python3 -m http.server 8080      # or any static server
# open http://localhost:8080 on your phone (same Wi-Fi) or desktop
```

The published artifact link in the conversation is the same page hosted.

## What is in the box

| File | Purpose |
|---|---|
| `core.js` | Pure game rules: grid, movement, boarding, win/lose, undo, shuffle, a solver, and the reverse-construction level generator. No DOM. |
| `levels.js` | 30 generated levels, each solver-verified and graded (`minSlots` = fewest parking slots that still solve it). |
| `app.js` | three.js renderer, procedural bus/passenger models, animations, HUD, panels, boosters, WebAudio sound. |
| `index.html` | Page shell and CSS. |
| `vendor/three.module.js` | three.js r160, vendored so the page has no external script dependency. |
| `tools/gen_levels.mjs` | Regenerates `levels.js`. Edit `levelSpec()` in `core.js` to change the difficulty ramp. |
| `tools/test.mjs` | Headless Chromium test at iPhone size: plays levels with the solver's solution, forces a loss, buys a slot, undoes, and checks for leaks and console errors. |
| `tools/debug.mjs` | Loads the page once, prints console output, saves a screenshot. |

## Rules implemented

- Buses of length 2 / 3 / 4 carry 6 / 16 / 24 passengers.
- A tapped bus drives in its arrow direction. If anything blocks it, it bumps
  and the blocker flashes. If the lane is clear it leaves the board and parks
  in the first free slot.
- Only the passenger at the head of the queue boards, and only into a parked
  bus of the same colour. A full bus drives away and frees its slot.
- Win when the queue is empty. Lose when every slot is full and none matches
  the head colour. The lose card offers a paid slot, a demo "ad" slot, undo
  or retry.
- Mystery buses are black until tapped. Hard levels get a ribbon on the
  start card.
- Boosters per level: 5 undo, 3 hint (solver-driven, highlights the next
  bus), 2 queue shuffle. Extra slots cost 100 coins; a win pays 50.
- Progress and coins persist in localStorage.

## Level generation

Levels are built backwards: each bus slides onto the board from the edge
along its own exit lane, so removing buses in reverse insertion order is
always possible. The passenger queue is that order with a bounded local
shuffle, which is what makes later levels need more parking slots. Every
level is then confirmed by the solver before it is written out.

```
npm run levels     # regenerate levels.js (about a minute)
npm test           # headless gameplay test (needs the global playwright)
```

## Known limits of the prototype

- No tunnels/spawners or VIP passengers yet; the slot row has the VIP-style
  layout but no VIP rule.
- The "ad" is a three-second countdown, not an ad SDK.
- Passengers are simple capsule figures without a walk cycle.
- Frame rate on a real iPhone has not been measured from this environment;
  the scene is a few hundred draw calls with a 2K shadow map, which is
  comfortable for recent devices. If it stutters on older phones, lower
  `sun.shadow.mapSize` to 1024 in `app.js`.
