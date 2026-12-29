# holywater: picture → playable sand

Our own build, inspired by the *idea* of DAO's "Substance". None of their code is used.
Status: **working concept: phases 0–2 done; next up is tweaks, then materials (phase 3)** · Last updated: 2026-12-15

## The pitch
Drop in any picture. It falls apart into grains of sand that you push around with your hands (webcam),
your head, mouse and keyboard, or your music. It runs entirely in the browser, with no server.

## Tech choices
| Part | Pick | Why |
|---|---|---|
| Structure | Plain `index.html` + ES modules, no build step | Easy to open, tweak and host anywhere |
| Simulation | WebGL2 GPGPU: particle state in float textures, ping-pong | Runs ~250k grains at 60 fps |
| Rendering | `gl.POINTS` with each grain coloured from its source pixel | Simple and fast; glow/trails come later |
| Hands + head | MediaPipe Tasks Vision (HandLandmarker, FaceLandmarker) | Free, runs in the browser |
| Audio | Web Audio `AnalyserNode` on mic or dropped file | Built in |
| Recording | `canvas.captureStream()` + `MediaRecorder` → WebM | Built in, so no muxer library |

## Core physics (the "feel")
Each grain stores `pos`, `vel` and `home` (the pixel it came from). Per frame:
- **spring** back toward `home` (strength slider; 0 = it never reassembles)
- **forces** from inputs (push, pull, swirl, blow)
- **damping/friction**, plus optional **gravity** (sand piles up at the bottom)
- a touch of **curl noise** so it never looks dead

## The contract (lets subagents work in parallel)
Every input module only writes to one shared object. The simulation only reads it.
```js
state.forces = [{ x, y, radius, strength, kind }] // kind: push|pull|swirl|blow, up to 16
state.audio  = { level, bass, mid, high }          // 0..1, smoothed
state.global = { gravity, spring, wind:{x,y} }
```

## Inputs → effects
- **Mouse/touch:** drag pushes, right-drag pulls, wheel sets brush size.
- **Hands:** each fingertip pushes, a pinch grabs (pull), an open palm blows, a fist swirls.
- **Head:** tilt adds sideways wind, mouth open adds a burst (stretch goal).
- **Keyboard:** Space = shockwave, G = gravity on/off, R = reassemble, 1–5 = presets.
- **Music:** bass pulses outward, mids add turbulence, highs make grains sparkle or jitter.

## Phases
0. ✅ **Skeleton:** page, image drop/paste, grains drawn in place *(me)*
1. ✅ **Sim + mouse:** the GPU sim and the core feel. Everything else depends on this *(me)*
2. **Fan-out, run in parallel by subagents:**
   - a) Audio module
   - b) Hands/head module (MediaPipe)
   - c) UI panel: sliders, presets, PNG/WebM capture
3. **Materials remix:** sand (default), ink-in-water, iron filings, embers
4. **Polish:** mobile/touch, performance tiers, save presets in localStorage

## Open questions
- ~~Working title~~ → **holywater** (an inside joke from the Waterhouse)
- Where it lives: a GitHub repo (this container is wiped when the session ends)
- Main tweak goals vs. Substance: what do we want to do *differently*?

## Log
- **2026-12-15:** Project started. Core sim, mouse/keys, audio, hands/head and UI panel all built (the last three by parallel subagents).
  Tested headless. Hand gesture thresholds and head-wind direction still need tuning on a real webcam.
  Known limitation: grains don't collide with each other, so the gravity "pile" is faked with layered floors.
- **2026-12-15:** Playable copy published as a private Claude artifact: https://claude.ai/artifact/L6qMU7k4BoAzuhSPurxxpx (camera, mic and downloads are blocked there; use localhost for the full thing).
- **2026-12-29:** Reference reel of the original (DAO's Substance) in action: https://www.instagram.com/be.of.dao/reel/DgwEtCaOvqA/
  Use it for *feel* only (how it moves and responds), not to copy their look. Waiting on screenshots or notes of the bits that stand out.
- **2026-12-29:** Feature round from the user's notes on the original:
  grains are now lit **spheres** (size slider up to 4), settings renamed to **flow/friction**, plus new **grouping** + **clump** (patches move as chunks, via a mipmapped copy of the sim state), a **grab** force (mouse left-drag, hand pinch/fist) that carries a patch and flings it on release, and **beat detection**: the sand bursts outward on each kick. There's also a **music** amount slider.
  Mouse mapping is now: drag = grab, right = push, shift = pull, alt = swirl.
  To tune on a real machine: beat burst strength (sim `uBeat * 35`), and grouping clumps look square/tiled at high values.
- **2026-12-29:** **3D relief mode** (`d` key / "3d" button): the photo becomes a height map and the spheres coat its surface.
  Depth comes from `js/depth.js`: an instant brightness-based fake first, then the AI model (transformers.js 3.8.1 + Depth Anything V2 small) replaces it.
  The AI only runs on real pictures once 3D is on (it's a big one-time download). You can also drop in your own depth map.
  `js/camera.js` handles the perspective camera (tilt, spin, gentle orbit sway), and mouse/hand positions are projected onto the surface.
  New sliders: relief (height), roll (grains slide downhill), tilt, spin. Verified headless: AI depth ran (wasm fallback) and the relief looks right.
  Inside the Claude page viewer the model download is blocked, so it uses the brightness fallback there.
- **2026-12-29:** The user shared a 55 s screen recording of the original. Contact-sheet notes, on what separates its look from ours:
  1. **Tiny grains, huge counts:** 1–2 px grains, probably around 1M of them, so the photo still reads as a photo, like film grain. Ours are chunky 5 px balls at about 80k.
  2. **Glitter:** random white specular glints sparkle across dark areas, like wet sand or snow.
  3. **Post-processing:** strong bloom (bright walls glow with a cyan-blue halo), red/cyan chromatic aberration at the edges, vignette, slightly overexposed and contrasty.
  4. **Wispy flow:** grains peel off the edges of shapes in thin hair-like filaments, which suggests finer curl noise plus trails/persistence. Removed sand reveals pure black, and the dust settles into a mound at the bottom.
  5. **Framing:** the picture fills the whole screen (cover, no border), with a subtle slow drifting/handheld camera and only a gentle 3D relief.
  Proposed next sprint: a "film grain" look with these five.
- **2026-12-29:** Second recording of the original (19 s, phone filming a laptop, Waterhouse logo as the picture). Notes:
  - **Truly 3D:** the picture becomes a solid object (here a block with cut-out windows) floating in a black void. Grains coat its surface in real 3D, not as a 2.5D height map.
  - **Orbit camera:** right-drag turns the view around a centre point.
  - **Grab and throw:** grabbing pulls a long stream or tendril of grains out of the object. Throwing it flings them, then they flow back home.
  - **Containment:** an invisible wall/box around the object keeps grains from flying off.
  - **Hands:** "pull your hands apart to blow it all away" (a two-hand gesture). White dots mark the cursor and hands.
  - **Look:** a horizontal blue anamorphic lens streak behind the object, plus the same fine glittery grain.
  - **UI hints:** a film-look toggle; a choice of what drives the shape (picture / model / background); shape modes along the lines of pyramid, diamond, cut, sponge (our own primitives, not a copy of their UI).
  Proposed next sprint: true-3D sim (xyz positions + velocities), orbit camera, containment box, 3D grab/throw, a two-hand blow-away gesture, a few shape modes, and the film-grain look from the first recording.
- **2026-12-29: True-3D sprint shipped.**
  - **Sim:** `sim.js` now stores xyz positions and velocities (MRT) plus a home texture (xyz + mask). Forces act along the view ray under the cursor.
  - **Shapes:** `shapes.js` builds homes for 5 shapes: flat, relief, slab, globe, curve. The relief and slab shapes use the depth map. "Cut dark" keys out dark backgrounds, e.g. a logo on black.
  - **Containment box:** auto-sized around the shape; grains bounce off it. Toggle with "walls".
  - **Camera:** `camera.js` is an orbit camera. Right-drag turns, wheel zooms, it drifts slowly when idle, `v` resets.
  - **Mouse:** drag = grab and throw, ctrl-drag = push, shift = pull, alt = swirl, shift+wheel = brush.
  - **Hands:** 3D forces, glowing hand dots, pull hands apart to blow everything away (also the `b` key).
  - **Film look:** `post.js` adds bloom, a cyan anamorphic streak, chromatic fringe, vignette, film grain, trails and exposure; `f` toggles it. Grains glitter in random flashes.
  - Grains slider goes up to 1400 (~1M grains); default 600.
  - Verified headless, no errors. Still to check on real hardware: frame rate at high grain counts, and the hand gestures.
