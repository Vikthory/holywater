// depth.js — turns the current photo into a height map (near = bright) so grains can ride a relief.
// fake(): instant heuristic. estimate(): Depth Anything v2 via transformers.js. loadFile(): user's own map.
const TF_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const MODEL = 'onnx-community/depth-anything-v2-small';
const LS_KEY = 'hw.depthAI';

const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
const filterOK = (() => { try { const x = mk(1, 1).getContext('2d'); x.filter = 'blur(2px)'; return x.filter === 'blur(2px)'; } catch { return false; } })();

// separable box blur on a Float32Array, 3 passes ≈ gaussian
function boxBlur(a, w, h, r) {
  if (r < 1) return a;
  const t = new Float32Array(a.length), n = 2 * r + 1;
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {           // horizontal a -> t
      const o = y * w; let s = 0;
      for (let i = -r; i <= r; i++) s += a[o + Math.min(w - 1, Math.max(0, i))];
      for (let x = 0; x < w; x++) {
        t[o + x] = s / n;
        s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {           // vertical t -> a
      let s = 0;
      for (let i = -r; i <= r; i++) s += t[Math.min(h - 1, Math.max(0, i)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = s / n;
        s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
      }
    }
  }
  return a;
}

// float field -> normalized grayscale canvas
function fieldToCanvas(f, w, h, lo = 0.01, hi = 0.99) {
  const sorted = Float32Array.from(f).sort();
  const a = sorted[(sorted.length * lo) | 0], b = sorted[Math.min(sorted.length - 1, (sorted.length * hi) | 0)];
  const k = b - a > 1e-6 ? 255 / (b - a) : 0;
  const c = mk(w, h), ctx = c.getContext('2d'), im = ctx.createImageData(w, h), d = im.data;
  for (let i = 0; i < f.length; i++) {
    const v = Math.max(0, Math.min(255, (f[i] - a) * k)); const j = i * 4;
    d[j] = d[j + 1] = d[j + 2] = v; d[j + 3] = 255;
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

// read any canvas into a grayscale float field at (w,h), then normalize into a new canvas
function normalizeTo(src, w, h, crop = 0) {
  const c = mk(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  if (crop) ctx.drawImage(src, crop, crop, src.width - 2 * crop, src.height - 2 * crop, 0, 0, w, h);
  else ctx.drawImage(src, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data, f = new Float32Array(w * h);
  for (let i = 0; i < f.length; i++) f[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return fieldToCanvas(f, w, h, 0, 1);
}

function fakeDepth(src) {
  const W = Math.max(1, src.width | 0), H = Math.max(1, src.height | 0);
  // work small: features are low-frequency anyway
  const s = Math.min(1, 192 / Math.max(W, H)), w = Math.max(2, Math.round(W * s)), h = Math.max(2, Math.round(H * s));
  const sc = mk(w, h), sx = sc.getContext('2d', { willReadFrequently: true });
  sx.drawImage(src, 0, 0, w, h);
  const d = sx.getImageData(0, 0, w, h).data, n = w * h;
  const L = new Float32Array(n), S = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = d[i * 4] / 255, g = d[i * 4 + 1] / 255, b = d[i * 4 + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    S[i] = mx > 0 ? (mx - mn) / mx : 0;
  }
  // local contrast: gradient magnitude, spread out so detailed regions read as one mass
  const E = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, xl = x > 0 ? i - 1 : i, xr = x < w - 1 ? i + 1 : i, yu = y > 0 ? i - w : i, yd = y < h - 1 ? i + w : i;
    E[i] = Math.hypot(L[xr] - L[xl], L[yd] - L[yu]);
  }
  const rr = Math.max(2, Math.round(Math.max(w, h) / 11));
  boxBlur(E, w, h, rr);
  let em = 1e-6; for (let i = 0; i < n; i++) em = Math.max(em, E[i]);
  const F = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, dx = (x / (w - 1)) * 2 - 1, dy = (y / (h - 1)) * 2 - 1;
    const centre = 1 - Math.min(1, Math.sqrt(dx * dx * 0.8 + dy * dy) / 1.3);
    const lower = (y / (h - 1)) * 0.5;   // ground in the lower part of a frame is usually nearer
    F[i] = 0.42 * L[i] + 0.22 * Math.sqrt(E[i] / em) + 0.16 * S[i] + 0.12 * centre + 0.08 * lower;
  }
  // heavy smoothing → reads as a soft relief rather than a photo
  const fc = fieldToCanvas(F, w, h, 0.005, 0.995);
  const blurPx = Math.max(1, Math.round(Math.max(w, h) / 40));
  let small;
  if (filterOK) {
    const pad = blurPx * 3, bc = mk(w + pad * 2, h + pad * 2), bx = bc.getContext('2d');
    bx.drawImage(fc, 0, 0, w, h, pad, pad, w, h);          // edge-extend so the blur doesn't darken borders
    bx.drawImage(fc, 0, 0, 1, h, 0, pad, pad, h); bx.drawImage(fc, w - 1, 0, 1, h, pad + w, pad, pad, h);
    bx.drawImage(bc, 0, pad, bc.width, 1, 0, 0, bc.width, pad); bx.drawImage(bc, 0, pad + h - 1, bc.width, 1, 0, pad + h, bc.width, pad);
    const b2 = mk(bc.width, bc.height), b2x = b2.getContext('2d');
    b2x.filter = `blur(${blurPx}px)`; b2x.drawImage(bc, 0, 0);
    small = normalizeTo(b2, w, h, pad);
  } else {
    const fd = fc.getContext('2d').getImageData(0, 0, w, h).data;
    const G = new Float32Array(n); for (let i = 0; i < n; i++) G[i] = fd[i * 4];
    boxBlur(G, w, h, blurPx);
    small = fieldToCanvas(G, w, h, 0, 1);
  }
  // smooth field: bilinear upscale keeps it soft and costs nothing
  const out = mk(W, H), ox = out.getContext('2d');
  ox.imageSmoothingEnabled = true; ox.imageSmoothingQuality = 'high';
  ox.drawImage(small, 0, 0, W, H);
  return out;
}

let cssDone = false;
function pill() {
  let el = document.getElementById('hw-depth');
  if (el) return el;
  if (!cssDone) {
    cssDone = true;
    const st = document.createElement('style');
    st.textContent = `#hw-depth{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:50;display:none;
      padding:6px 12px 7px;border:1px solid var(--line,rgba(255,255,255,.1));border-radius:999px;background:var(--glass,rgba(8,12,14,.72));
      -webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);color:var(--ink,#e6eef0);pointer-events:none;
      font:500 10px/1.3 ui-monospace,SF Mono,Menlo,Consolas,monospace;letter-spacing:.08em;white-space:nowrap;min-width:180px;text-align:center}
      #hw-depth.on{display:block}#hw-depth.fail{color:var(--dim,#7d8a8e)}
      #hw-depth i{display:block;height:2px;margin-top:5px;border-radius:2px;background:var(--line,rgba(255,255,255,.1));overflow:hidden}
      #hw-depth i b{display:block;height:100%;width:0;background:var(--ink,#e6eef0);transition:width .2s}
      #hw-depth i.busy b{width:30%;animation:hwdepth 1.1s ease-in-out infinite}
      @keyframes hwdepth{0%{transform:translateX(-100%)}100%{transform:translateX(340%)}}`;
    document.head.appendChild(st);
  }
  el = document.createElement('div'); el.id = 'hw-depth';
  el.innerHTML = '<span></span><i><b></b></i>';
  document.body.appendChild(el);
  return el;
}

export function createDepth(state = {}) {
  let status = 'idle', pipe = null, pipeP = null, hideT = 0;
  let aiEnabled = true;
  try { const v = localStorage.getItem(LS_KEY); if (v !== null) aiEnabled = v !== '0' && v !== 'false'; } catch {}

  function show(text, pct, fail = false) {
    const el = pill(); clearTimeout(hideT);
    el.className = 'on' + (fail ? ' fail' : '');
    el.firstChild.textContent = text;
    const bar = el.lastChild; bar.style.display = fail ? 'none' : '';
    bar.className = pct == null ? 'busy' : ''; bar.firstChild.style.width = pct == null ? '' : `${Math.max(0, Math.min(100, pct))}%`;
    if (fail) hideT = setTimeout(hide, 4000);
  }
  function hide() { const el = document.getElementById('hw-depth'); if (el) el.className = ''; }

  async function getPipe(onProgress) {
    if (pipe) return pipe;
    if (pipeP) return pipeP;
    pipeP = (async () => {
      status = 'loading model'; show('loading depth model…', null);
      let tf;
      try { tf = await import(/* webpackIgnore: true */ TF_URL); }
      catch (e) { throw new Error('could not load transformers.js (offline or CDN blocked)'); }
      const files = new Map();
      const progress_callback = (p) => {
        let pct = null, loaded = 0, total = 0;
        if (p && p.file && p.total) { files.set(p.file, [p.loaded || 0, p.total]); }
        for (const [l, t] of files.values()) { loaded += l; total += t; }
        if (total) pct = (loaded / total) * 100;
        else if (p && typeof p.progress === 'number') pct = p.progress;
        if (status === 'loading model') show(`loading depth model ${pct == null ? '…' : Math.round(pct) + '%'}`, pct);
        try { onProgress && onProgress({ status: p?.status ?? 'progress', progress: pct, loaded, total }); } catch {}
      };
      const make = (device) => tf.pipeline('depth-estimation', MODEL, {
        device, dtype: device === 'webgpu' ? 'fp16' : 'q8', progress_callback,
      });
      let p;
      if (typeof navigator !== 'undefined' && navigator.gpu) {
        try { p = await make('webgpu'); } catch (e) { console.warn('[depth] webgpu failed, falling back to wasm', e); }
      }
      if (!p) p = await make('wasm');
      pipe = { p, tf };
      return pipe;
    })();
    try { return await pipeP; }
    catch (e) { pipeP = null; throw e; }
  }

  async function estimate(src, onProgress) {
    const W = src.width | 0, H = src.height | 0;
    try {
      if (!W || !H) throw new Error('empty source image');
      const { p, tf } = await getPipe(onProgress);
      status = 'estimating'; show('estimating depth…', null);
      try { onProgress && onProgress({ status: 'estimating', progress: null, loaded: 0, total: 0 }); } catch {}
      const input = tf.RawImage && tf.RawImage.fromCanvas ? tf.RawImage.fromCanvas(src) : src.toDataURL('image/png');
      const out = await p(input);
      const res = Array.isArray(out) ? out[0] : out;
      let dc;
      if (res?.depth?.toCanvas) dc = res.depth.toCanvas();
      else if (res?.predicted_depth) {
        const t = res.predicted_depth, dims = t.dims, ph = dims[dims.length - 2], pw = dims[dims.length - 1];
        const f = Float32Array.from(t.data); dc = fieldToCanvas(f, pw, ph, 0, 1);
      } else throw new Error('model returned no depth');
      const c = normalizeTo(dc, W, H);
      status = 'ready'; hide();
      return c;
    } catch (e) {
      const msg = (e && e.message ? e.message : String(e)).split('\n')[0].slice(0, 80);
      status = `failed: ${msg}`;
      show('depth: brightness fallback (AI model unavailable)', null, true);
      console.warn('[depth] estimate failed:', e);
      throw new Error(`depth estimation failed: ${msg}`);
    }
  }

  async function loadFile(file, { width, height } = {}) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url;
      await img.decode().catch(() => { throw new Error('could not read depth-map image'); });
      const w = width || img.naturalWidth, h = height || img.naturalHeight;
      return normalizeTo(img, w, h);
    } finally { URL.revokeObjectURL(url); }
  }

  function fake(src) {
    try { return fakeDepth(src); }
    catch (e) {
      console.warn('[depth] fake failed', e);
      const c = mk(src?.width || 1, src?.height || 1), x = c.getContext('2d');
      x.fillStyle = '#808080'; x.fillRect(0, 0, c.width, c.height);
      return c;
    }
  }

  const ctl = {
    fake, estimate, loadFile,
    get status() { return status; },
    get aiEnabled() { return aiEnabled; },
    set aiEnabled(v) { aiEnabled = !!v; try { localStorage.setItem(LS_KEY, aiEnabled ? '1' : '0'); } catch {} },
  };
  state.depthCtl = ctl;
  return { update(dt) {} };
}
