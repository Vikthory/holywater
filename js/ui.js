// Control panel: sliders, presets, inputs, capture. Lives in <div id="ui">; only touches `state`.
const CSS = `
#ui { position: fixed; top: 12px; right: 12px; width: 212px; max-height: calc(100% - 24px); overflow: auto;
  background: var(--glass); border: 1px solid var(--line); border-radius: 8px; backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px); transition: opacity .25s; user-select: none; scrollbar-width: thin; z-index: 5; }
#ui .hd { display: flex; justify-content: space-between; padding: 7px 10px; cursor: pointer; color: var(--dim);
  text-transform: lowercase; letter-spacing: .2em; }
#ui .hd:hover { color: var(--ink); }
#ui.closed .bd { display: none; }
#ui.closed .hd .car { transform: rotate(-90deg); }
#ui .car { transition: transform .2s; }
#ui .bd { padding: 0 10px 8px; }
#ui section { border-top: 1px solid var(--line); padding: 6px 0 4px; }
#ui h4 { margin: 0 0 4px; font: inherit; font-size: 9px; color: var(--dim); text-transform: uppercase; letter-spacing: .18em; }
#ui label.s { display: grid; grid-template-columns: 66px 1fr 30px; align-items: center; gap: 6px; height: 18px; color: var(--dim); }
#ui label.s b { font-weight: 500; color: var(--ink); text-align: right; font-size: 10px; }
#ui input[type=range] { -webkit-appearance: none; appearance: none; width: 100%; height: 2px; background: var(--line); outline: none; margin: 0; }
#ui input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 9px; height: 9px; border-radius: 50%; background: var(--ink); cursor: pointer; }
#ui input[type=range]::-moz-range-thumb { width: 9px; height: 9px; border: 0; border-radius: 50%; background: var(--ink); cursor: pointer; }
#ui .row { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0 2px; }
#ui button { flex: 1 1 auto; font: inherit; font-size: 10px; color: var(--ink); background: rgba(255,255,255,.04);
  border: 1px solid var(--line); border-radius: 4px; padding: 3px 4px; cursor: pointer; text-transform: lowercase; letter-spacing: .02em; }
#ui button:hover { background: rgba(255,255,255,.1); }
#ui button.on { background: var(--ink); color: #000; border-color: var(--ink); }
#ui button.rec.on { background: rgba(230,50,50,.18); border-color: #e33; color: #fbb; }
#ui input[type=file] { display: none; }
#ui .meters { display: flex; gap: 6px; align-items: center; margin-top: 4px; color: var(--dim); font-size: 9px; }
#ui .meters i { flex: 1; height: 3px; background: var(--line); position: relative; overflow: hidden; }
#ui .meters i::after { content: ''; position: absolute; inset: 0; background: var(--ink); transform-origin: left;
  transform: scaleX(var(--v, 0)); }
#ui .msg { color: #f99; font-size: 9px; min-height: 0; margin-top: 2px; }
#ui .msg:empty { display: none; }
#ui .dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #e33; margin-right: 4px;
  animation: hwblink 1s infinite; }
@keyframes hwblink { 50% { opacity: .2; } }
`;

const SLIDERS = [ // key, label, min, max, step
  ['pointScale', 'size', 0.3, 4, 0.01], ['noise', 'flow', 0, 1.5, 0.01], ['damping', 'friction', 0.2, 8, 0.05],
  ['grouping', 'grouping', 0, 10, 0.1], ['clump', 'clump', 1, 7, 1], ['spring', 'spring', 0, 20, 0.1],
  ['gravity', 'gravity', 0, 6, 0.05], ['brush', 'brush', 0.03, 0.6, 0.005], ['music', 'music', 0, 3, 0.05],
];
const SLIDERS3D = [['relief', 'relief', 0, 1.5, 0.01], ['cutout', 'cut dark', 0, 0.8, 0.01], ['zoom', 'zoom', 0.4, 3, 0.01]];
const SLIDERS_FILM = [
  ['glitter', 'glitter', 0, 2, 0.01], ['bloom', 'bloom', 0, 2, 0.01], ['streak', 'streak', 0, 2, 0.01], ['aberration', 'fringe', 0, 2, 0.01],
  ['vignette', 'vignette', 0, 1, 0.01], ['filmGrain', 'grain', 0, 1, 0.01], ['trails', 'trails', 0, 0.95, 0.01], ['exposure', 'exposure', 0.3, 3, 0.01],
];
const FILM_DEFAULTS = { bloom: 0.55, streak: 0.6, aberration: 0.5, vignette: 0.55, filmGrain: 0.25, trails: 0, exposure: 0.95 };
const SHAPE_NAMES = ['flat', 'relief', 'slab', 'globe', 'curve'];
const PRESETS = {
  sand: { spring: 8, damping: 2.5, noise: 0.15, gravity: 0, pointScale: 1, grouping: 0 },
  ink: { spring: 2, damping: 0.8, noise: 1.1, gravity: 0, pointScale: 2.2, grouping: 0 },
  dust: { spring: 1, damping: 4, noise: 0.5, gravity: 0, pointScale: 0.9, grouping: 0 },
  jelly: { spring: 18, damping: 0.6, noise: 0.05, gravity: 0, pointScale: 1.6, grouping: 4 },
};
const fmt = v => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2));
const slider = (k, l, min, max, step) =>
  `<label class="s">${l}<input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}"><b data-v="${k}"></b></label>`;

export function createUI(state) {
  const g = state.global;
  for (const [k, v] of Object.entries(FILM_DEFAULTS)) if (g[k] === undefined) g[k] = v;
  const root = document.getElementById('ui');
  if (!root) return { update() {} };
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  root.innerHTML = `
  <div class="hd" data-a="toggle"><span>controls</span><span class="car">▾</span></div>
  <div class="bd">
    <section><h4>picture</h4>
      <div class="row"><button data-a="open">open image</button><button data-a="snap">camera snap</button></div>
      ${slider('grains', 'grains', 200, 1400, 10)}
      <input type="file" accept="image/*" data-f="image">
    </section>
    <section><h4>feel</h4>${SLIDERS.map(s => slider(...s)).join('')}
      <div class="row">${['splash', 'gravity', 'scatter', 'reassemble'].map(a => `<button data-act="${a}">${a}</button>`).join('')}</div>
    </section>
    <section><h4>shape · d · right-drag turns</h4>
      <div class="row">${SHAPE_NAMES.map(n => `<button data-shape="${n}">${n}</button>`).join('')}</div>
      ${SLIDERS3D.map(s => slider(...s)).join('')}
      <div class="row"><button data-a="orbit">drift</button><button data-a="walls">walls</button><button data-a="view">reset view</button></div>
      <div class="row"><button data-a="ai">ai depth</button><button data-a="depthmap">own depth</button><button data-a="redepth">redo</button></div>
      <input type="file" accept="image/*" data-f="depth">
    </section>
    <section><h4>film · f</h4>
      <div class="row"><button data-a="film">film look</button><button data-a="blow">blow away · b</button></div>
      ${SLIDERS_FILM.map(s => slider(...s)).join('')}
    </section>
    <section><h4>presets · 1–4</h4>
      <div class="row">${Object.keys(PRESETS).map(p => `<button data-p="${p}">${p}</button>`).join('')}</div>
    </section>
    <section><h4>inputs</h4>
      <div class="row"><button data-a="hands">camera hands</button><button data-a="mic">mic</button><button data-a="music">music file</button></div>
      <input type="file" accept="audio/*" data-f="music">
      <div class="meters">b<i data-m="bass"></i>m<i data-m="mid"></i>h<i data-m="high"></i></div>
      <div class="msg"></div>
    </section>
    <section><h4>capture</h4>
      <div class="row"><button data-a="png">png</button><button class="rec" data-a="record">record</button></div>
    </section>
  </div>`;

  const $ = s => root.querySelector(s);
  const $$ = s => [...root.querySelectorAll(s)];
  const msgEl = $('.msg');
  let msgTimer;
  const msg = (t) => { msgEl.textContent = t; clearTimeout(msgTimer); if (t) msgTimer = setTimeout(() => (msgEl.textContent = ''), 6000); };
  const fail = (what) => (e) => { console.warn(what, e); msg(`${what}: ${e?.message || e || 'failed'}`.slice(0, 120)); };

  let lastSrc = null; // last picture we loaded, so the grains slider can re-sample it
  const load = (src) => { lastSrc = src; return Promise.resolve(state.setImage?.(src)).catch(fail('image')); };

  const sync = () => {
    for (const el of $$('input[data-k]')) {
      const k = el.dataset.k, v = g[k];
      if (typeof v !== 'number') continue;
      if (document.activeElement !== el) el.value = v;
      root.querySelector(`[data-v="${k}"]`).textContent = fmt(v);
    }
    const preset = Object.keys(PRESETS).find(p => Object.entries(PRESETS[p]).every(([k, v]) => Math.abs(g[k] - v) < 1e-3));
    for (const b of $$('[data-p]')) b.classList.toggle('on', b.dataset.p === preset);
    $('[data-a="hands"]').classList.toggle('on', !!state.handsCtl?.active);
    for (const b of $$('[data-shape]')) b.classList.toggle('on', b.dataset.shape === g.shape);
    $('[data-a="walls"]').classList.toggle('on', g.walls !== false);
    $('[data-a="film"]').classList.toggle('on', !!g.film);
    $('[data-a="orbit"]').classList.toggle('on', !!g.orbit);
    $('[data-a="ai"]').classList.toggle('on', !!state.depthCtl?.aiEnabled);
    const am = audioActive(), kind = typeof am === 'string' ? am : audioMode; // active may be a bool or 'mic'|'file'
    $('[data-a="mic"]').classList.toggle('on', !!am && kind === 'mic');
    $('[data-a="music"]').classList.toggle('on', !!am && (kind === 'music' || kind === 'file'));
  };
  const applyPreset = (name) => { Object.assign(g, PRESETS[name]); sync(); };

  root.addEventListener('input', (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    g[k] = parseFloat(e.target.value);
    if (k === 'relief' || k === 'cutout') state.rebuild?.();
    root.querySelector(`[data-v="${k}"]`).textContent = fmt(g[k]);
  });
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.k === 'grains' && lastSrc) load(lastSrc);
    const f = t.files?.[0];
    if (!f) return;
    if (t.dataset.f === 'image') load(f);
    if (t.dataset.f === 'depth') Promise.resolve(state.setDepth?.(f)).catch(fail('depth map'));
    if (t.dataset.f === 'music') {
      audioMode = 'music';
      call(state.audioCtl, 'playFile', 'music', f);
    }
    t.value = '';
  });

  const audioActive = () => { const a = state.audioCtl?.active; return a && a !== 'off' ? a : false; };
  let audioMode = null; // 'mic' | 'music': which button owns the audio controller
  const call = (obj, fn, what, ...args) => {
    msg('');
    if (typeof obj?.[fn] !== 'function') return fail(what)(new Error('not available'));
    let r;
    try { r = obj[fn](...args); } catch (e) { r = Promise.reject(e); }
    Promise.resolve(r).catch(fail(what)).finally(sync);
  };
  const actions = {
    toggle: () => root.classList.toggle('closed'),
    walls: () => { g.walls = g.walls === false; sync(); },
    film: () => { state.actions?.film?.(); sync(); },
    blow: () => state.actions?.blowAway?.(1),
    view: () => state.actions?.resetView?.(),
    orbit: () => { g.orbit = !g.orbit; sync(); },
    ai: () => { if (state.depthCtl) { state.depthCtl.aiEnabled = !state.depthCtl.aiEnabled; state.refreshDepth?.(); } sync(); },
    depthmap: () => $('[data-f="depth"]').click(),
    redepth: () => state.refreshDepth?.(),
    open: () => $('[data-f="image"]').click(),
    music: () => (audioMode === 'music' && audioActive() ? call(state.audioCtl, 'stop', 'music') : $('[data-f="music"]').click()),
    snap: () => {
      const v = state.handsCtl?.video;
      if (v && !v.paused && v.readyState >= 2) load(v);
      else msg('start camera hands first');
    },
    hands: () => call(state.handsCtl, state.handsCtl?.active ? 'stop' : 'start', 'camera'),
    mic: () => {
      const stop = audioMode === 'mic' && audioActive();
      audioMode = 'mic';
      call(state.audioCtl, stop ? 'stop' : 'startMic', 'mic');
    },
    png: () => state.canvas.toBlob(b => b && download(b, 'png'), 'image/png'),
    record: () => (rec ? rec.stop() : startRec()),
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a],[data-act],[data-p],[data-shape]');
    if (!b) return;
    if (b.dataset.shape) { state.actions?.shape?.(b.dataset.shape); sync(); }
    else if (b.dataset.a) actions[b.dataset.a]();
    else if (b.dataset.act) state.actions?.[b.dataset.act]?.();
    else applyPreset(b.dataset.p);
    if (b.tagName === 'BUTTON') b.blur(); // keep keyboard shortcuts working
  });

  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    const name = Object.keys(PRESETS)[+e.key - 1];
    if (name) applyPreset(name);
  });

  // ---- capture ----
  function download(blob, ext) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `holywater-${ts}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  let rec = null, recStart = 0;
  const recBtn = $('[data-a="record"]');
  function startRec() {
    if (!window.MediaRecorder || !state.canvas.captureStream) return msg('recording not supported');
    const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    const mimeType = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
    const stream = state.canvas.captureStream(60);
    for (const t of state.audioCtl?.stream?.getAudioTracks?.() || []) stream.addTrack(t);
    const chunks = [];
    try { rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 12e6 } : {}); }
    catch (e) { rec = null; return fail('record')(e); }
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      const type = rec?.mimeType || mimeType || 'video/webm';
      download(new Blob(chunks, { type }), type.includes('mp4') ? 'mp4' : 'webm');
      stream.getVideoTracks().forEach(t => t.stop());
      rec = null; recBtn.classList.remove('on'); recBtn.textContent = 'record';
    };
    rec.start(250);
    recStart = performance.now();
    recBtn.classList.add('on');
  }

  sync();
  let acc = 0;
  const meters = $$('[data-m]');
  return {
    update(dt) {
      for (const m of meters) m.style.setProperty('--v', Math.min(1, state.audio?.[m.dataset.m] || 0).toFixed(3));
      if (rec) {
        const s = Math.floor((performance.now() - recStart) / 1000);
        const t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        if (recBtn.dataset.t !== t) { recBtn.dataset.t = t; recBtn.innerHTML = `<span class="dot"></span>stop ${t}`; }
      }
      if ((acc += dt) > 0.25) { acc = 0; sync(); }
    },
  };
}
