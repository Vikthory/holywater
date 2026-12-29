import { createSim } from './sim.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { createHands } from './hands.js';
import { createUI } from './ui.js';

const canvas = document.getElementById('gl');
const showError = msg => { const el = document.getElementById('err'); el.textContent = msg; el.classList.add('on'); };

// Shared state: the ONLY thing modules talk through. See PLAN.md "contract".
export const state = {
  forces: [],                                  // rebuilt every frame by input modules
  audio: { level: 0, bass: 0, mid: 0, high: 0, beat: 0, beats: 0 },
  global: { gravity: 0, spring: 8, damping: 2.5, noise: 0.15, wind: { x: 0, y: 0 }, brush: 0.15, pointScale: 1.6, grains: 360, grouping: 0, clump: 4, music: 1 },
  impulses: { scatter: 0 },
  view: { aspect: 1, width: 1, height: 1, dpr: 1 },
  imgSize: { w: 1, h: 1 },
  time: 0,
  canvas,
  // client (CSS px) -> world coords
  toWorld(cx, cy) {
    const r = canvas.getBoundingClientRect();
    return { x: ((cx - r.left) / r.width * 2 - 1) * state.view.aspect, y: 1 - (cy - r.top) / r.height * 2 };
  },
  // normalized video/camera coords (0..1, y down, as MediaPipe gives) -> world, mirrored like a selfie
  fromNormalized(nx, ny, mirror = true) {
    return { x: ((mirror ? 1 - nx : nx) * 2 - 1) * state.view.aspect, y: 1 - ny * 2 };
  },
  setImage: null, // (CanvasImageSource | File | Blob | url string) => Promise
};

let gl, sim, srcAspect = 1;
try {
  gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 is not available in this browser.');
  sim = createSim(gl);
} catch (e) { showError(e.message); throw e; }

function fitImage() {
  const a = state.view.aspect;
  let h = 1.7, w = h * srcAspect;
  if (w > 1.8 * a) { w = 1.8 * a; h = w / srcAspect; }
  state.imgSize = { w, h };
}

function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
  state.view = { aspect: canvas.width / canvas.height, width: canvas.width, height: canvas.height, dpr };
  fitImage();
}
addEventListener('resize', resize);
resize();

async function toDrawable(src) {
  if (typeof src === 'string') { const img = new Image(); img.crossOrigin = 'anonymous'; img.src = src; await img.decode(); return img; }
  if (src instanceof Blob) return createImageBitmap(src);
  return src;
}

state.setImage = async (src, { scatter = true } = {}) => {
  const img = await toDrawable(src);
  const sw = img.videoWidth || img.naturalWidth || img.width, sh = img.videoHeight || img.naturalHeight || img.height;
  const max = state.global.grains, s = Math.min(1, max / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * s)), h = Math.max(1, Math.round(sh * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  srcAspect = w / h;
  fitImage();
  sim.setImage(c, w, h, scatter);
};

function defaultImage() {
  const c = document.createElement('canvas');
  c.width = 640; c.height = 400;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 640, 400);
  g.addColorStop(0, '#0b3d5c'); g.addColorStop(0.5, '#2a9db5'); g.addColorStop(1, '#d8f3f0');
  x.fillStyle = g; x.fillRect(0, 0, 640, 400);
  for (let i = 0; i < 9; i++) {
    x.strokeStyle = `rgba(255,255,255,${0.08 + i * 0.02})`; x.lineWidth = 3;
    x.beginPath();
    for (let px = 0; px <= 640; px += 8) x.lineTo(px, 300 + i * 10 + Math.sin(px / 40 + i) * 8);
    x.stroke();
  }
  x.fillStyle = '#ffffff'; x.font = 'bold 92px ui-monospace, Menlo, monospace'; x.textAlign = 'center';
  x.fillText('holywater', 320, 200);
  return c;
}

// drag & drop / paste
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragover'); });
addEventListener('dragleave', () => document.body.classList.remove('dragover'));
addEventListener('drop', e => {
  e.preventDefault(); document.body.classList.remove('dragover');
  const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'));
  if (f) state.setImage(f);
});
addEventListener('paste', e => {
  const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
  if (f) state.setImage(f);
});

await state.setImage(defaultImage());

const modules = [createInput(state, canvas)];
for (const make of [createAudio, createHands, createUI]) {
  try { modules.push(make(state)); } catch (e) { console.error(make.name, e); }
}

let prev = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - prev) / 1000);
  prev = now;
  state.time += dt;
  state.forces.length = 0;
  for (const m of modules) m.update?.(dt);
  sim.step(state, dt / 2);
  sim.step(state, dt / 2);
  sim.render(state);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.holywater = state; // handy for poking at in the console
