# holywater 🌊

Picture → playable sand. Push it around with your hands (webcam), head, mouse, keyboard or music.
Runs entirely in the browser (WebGL2 + MediaPipe + Web Audio). Personal project. See `PLAN.md` for the roadmap.

## Run it
ES modules need a local server (double-clicking `index.html` won't work):

```bash
cd holywater && python3 -m http.server 8000
```
Then open http://localhost:8000 in Chrome or Edge. Camera and mic work on `localhost` without https.

## Controls
| Input | Does |
|---|---|
| drag / right-drag / shift-drag / alt-drag | grab / push / pull / swirl |
| wheel | brush size |
| space · g · s · r · h | splash · gravity · scatter · reassemble · hide UI |
| 1–4 | presets: sand, ink, dust, jelly |
| hands | fingertips push · pinch or fist grabs and carries · fast open palm blows |
| head | tilt = wind · open mouth = splash |
| music | bass pulses · mids churn · highs sparkle (mic, or drop an audio file) |

Drop or paste any image to swap the picture. Use the panel for PNG snapshots and WebM recording.

## Layout
`js/sim.js` GPU sim · `js/input.js` mouse+keys · `js/hands.js` MediaPipe · `js/audio.js` analysis · `js/ui.js` panel · `js/main.js` wiring.
Modules only talk through the shared `state` object (see PLAN.md "contract").
