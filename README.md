# Backroads

Slow Roads, but with real cities, live races, a minimap, fuel risk, and cars
you buy with cash you earn racing. Five AIs each built one piece; this
package is all of it wired together into one working game.

## Who built what

| File | AI | Job |
|---|---|---|
| `game-core.js` | ChatGPT | Engine: scene, terrain, highways between cities, driving physics, chase camera |
| `world.js` | Copilot | Buildings inside each city, gas stations along the highway, minimap data feed |
| `minimap.js` | (paired with world.js) | Bottom-center minimap rendering |
| `garage.js` | Grok | Car catalog, buy/select UI, speed/cash/fuel HUD, refuel mechanic |
| `events.js` | Gemini | Ambient traffic + live race events with rubber-banding AI |
| `integration.js` | Claude | Boots everything in order, fixes the mismatches below, adds save/load |

## What was mismatched and what I fixed

Each AI only saw its own prompt, so their files didn't agree on a shared
"language" for game state. Nothing here needed a rewrite — just glue:

- **Two worlds tried to exist.** Copilot's `world.js` called `initWorld()`
  again on top of ChatGPT's, which would have built a second overlapping
  scene. Renamed to `initWorldExtras(scene, cities, roadPath)` — it now adds
  buildings/gas stations onto the scene that already exists.
- **Player position lived in two places.** `garage.js` and `events.js` both
  expect the player's position on `window.gameState` (as `.position` and
  `.player` respectively), but the real transform lives on
  `WORLD.player.mesh.position` inside the Three.js engine. `integration.js`
  copies it across every frame.
- **Gas station shape didn't match.** Copilot's stations were
  `{ type, x, z }`; Grok's fuel system needs
  `{ id, position: {x,y,z}, pricePerUnit }`. `world.js` now emits both shapes
  in one object.
- **Buying a car did nothing to the car.** Grok's garage tracked stats
  (speed/accel/handling) but nothing pushed them into ChatGPT's physics
  settings. `integration.js` applies them whenever `currentCarId` changes.
  Similarly, running out of fuel or standing at a pump didn't actually stop
  the car — `integration.js` wraps the engine's input so throttle is cut
  while `canAccelerate` is false or `isRefueling` is true.
  fully accelerate.
- **Traffic and race opponents had no bodies.** Gemini's `events.js` is pure
  logic (positions, checkpoints, rubber-banding) with nothing rendering it.
  `integration.js` gives every traffic car and AI racer a box mesh and keeps
  it synced each frame.
- **No live events existed to trigger.** `events.js` expected `map.events`
  and `map.paths` (loop paths for traffic + race checkpoints); neither was
  ever generated. `world.js` now builds a closed loop around each city and
  hands both back from `initWorldExtras()`.
- **No save/load.** Progress (cash, owned cars, current car, fuel) now
  persists to `localStorage` every 15s and on tab close, and reloads before
  the garage's defaults would otherwise stomp it.

## Controls

- `W/A/S/D` or arrow keys — drive
- `Space` — handbrake / drift
- `G` — open/close garage
- `Escape` — settings / pause (when garage is closed)
- Drive near a gas pump icon to refuel; drive into a yellow diamond on the
  minimap (or in the world) to trigger a live race.

## Hosting on GitHub Pages

1. Create a new repo (or use an existing one).
2. Drag all files in this folder straight into the repo root:
   `index.html`, `game-core.js`, `world.js`, `minimap.js`, `garage.js`,
   `events.js`, `integration.js`.
3. Commit to `main`.
4. Repo → Settings → Pages → Source: `Deploy from a branch` → Branch: `main`
   / `root`.
5. Your game will be live at `https://<username>.github.io/<repo>/` within
   a minute or two.

No build step, no bundler, no backend — it's all static files and a CDN
Three.js import, so Pages is all you need.

## Known limitations / good next prompts

- Cities and gas stations are simple boxes/cylinders — a good next prompt
  for whichever AI built `world.js` is varied building models + textured
  road surfaces.
- The "km/h" number is a stylized arcade scale, not physically simulated.
- `unlockedCities` exists in the save data but nothing gates cities behind
  progress yet — good hook for a future "unlock the next city" prompt.
- Only one player car is rendered driving; multiplayer wasn't part of this
  round the way it was in the video, but the same Claude-integration pattern
  (shared `gameState`, one AI per system) extends cleanly to it.
