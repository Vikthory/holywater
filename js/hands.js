// Hands + head via MediaPipe Tasks Vision. Writes into state.forces every frame (see PLAN.md "contract").
// MediaPipe is only downloaded when state.handsCtl.start() is called.
const MP_VER = '0.10.22-rc.20250304';
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task';

const TIPS = [4, 8, 12, 16, 20];
const PALM = [0, 5, 9, 13, 17];
const HAND_LINKS = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
// face mesh indices
const EYE_L = 33, EYE_R = 263, LIP_UP = 13, LIP_LO = 14, FOREHEAD = 10, CHIN = 152;

const CSS = `
.hw-cam{position:fixed;left:12px;bottom:12px;width:200px;aspect-ratio:4/3;border-radius:12px;overflow:hidden;
  opacity:.55;pointer-events:none;z-index:20;box-shadow:0 4px 18px rgba(0,0,0,.35);background:#000;transition:opacity .2s}
.hw-cam video,.hw-cam canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transform:scaleX(-1)}
.hw-cam.off{display:none}
body.hide .hw-cam{display:none}`;

let mpModule = null; // cached dynamic import

async function loadVision() {
  if (!mpModule) {
    try { mpModule = await import(`${MP_BASE}/vision_bundle.mjs`); }
    catch (e) { throw new Error(`Could not load MediaPipe from the CDN (${e.message || e}). Check your connection.`); }
  }
  return mpModule;
}

async function makeLandmarker(Cls, fileset, modelAssetPath, opts) {
  try { return await Cls.createFromOptions(fileset, { baseOptions: { modelAssetPath, delegate: 'GPU' }, runningMode: 'VIDEO', ...opts }); }
  catch (e) {
    console.warn('hands: GPU delegate failed, falling back to CPU', e);
    return Cls.createFromOptions(fileset, { baseOptions: { modelAssetPath, delegate: 'CPU' }, runningMode: 'VIDEO', ...opts });
  }
}

function cameraError(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Camera permission was denied.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No camera was found.';
  if (n === 'NotReadableError') return 'The camera is in use by another app.';
  if (!navigator.mediaDevices?.getUserMedia) return 'Camera access needs a secure page (https or localhost).';
  return `Could not open the camera: ${e?.message || e}`;
}

export function createHands(state) {
  let active = false, starting = null;
  let stream = null, video = null, handLm = null, faceLm = null;
  let lastVideoTime = -1, frameNo = 0;
  let hands = [];     // last detection: [{ pts:[{x,y}] world, raw:[{x,y}] normalized }]
  let face = null;    // { raw: [...] } normalized
  const tracks = [];  // per-hand slot smoothing: { pts:[{x,y}], vel:[{x,y}], t }
  let wind = 0, mouthCooldown = 0, mouthWasOpen = false;
  const bursts = [];  // { x, y, age }

  // overlay
  let wrap = null, canvas = null, ctx = null, showOverlay = true;
  function ensureOverlay() {
    if (wrap) return;
    if (!document.getElementById('hw-cam-css')) {
      const s = document.createElement('style'); s.id = 'hw-cam-css'; s.textContent = CSS; document.head.appendChild(s);
    }
    wrap = document.createElement('div'); wrap.className = 'hw-cam';
    canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
    ctx = canvas.getContext('2d');
    wrap.append(video, canvas);
    document.body.appendChild(wrap);
    syncOverlay();
  }
  function syncOverlay() { if (wrap) wrap.classList.toggle('off', !showOverlay || !active); }

  async function start() {
    if (active) return;
    if (starting) return starting;
    starting = (async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error(cameraError(null));
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      } catch (e) { throw new Error(cameraError(e)); }
      try {
        video ||= document.createElement('video');
        video.muted = true; video.playsInline = true; video.autoplay = true;
        video.srcObject = stream;
        await video.play().catch(() => {});
        const { FilesetResolver, HandLandmarker, FaceLandmarker } = await loadVision();
        let fileset;
        try { fileset = await FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`); }
        catch (e) { throw new Error(`Could not load the MediaPipe runtime (${e.message || e}).`); }
        try {
          [handLm, faceLm] = await Promise.all([
            makeLandmarker(HandLandmarker, fileset, HAND_MODEL, { numHands: 2 }),
            makeLandmarker(FaceLandmarker, fileset, FACE_MODEL, { numFaces: 1 }).catch(e => { console.warn('hands: face model failed, head tracking off', e); return null; }),
          ]);
        } catch (e) { throw new Error(`Could not load the hand-tracking model (${e.message || e}).`); }
        ensureOverlay();
        active = true; lastVideoTime = -1;
        syncOverlay();
      } catch (e) { teardown(); throw e; }
    })();
    try { await starting; } finally { starting = null; }
  }

  function teardown() {
    active = false;
    stream?.getTracks().forEach(t => t.stop()); stream = null;
    if (video) video.srcObject = null;
    handLm?.close?.(); faceLm?.close?.(); handLm = faceLm = null;
    hands = []; face = null; tracks.length = 0; bursts.length = 0;
    wind = 0; state.global.wind.x = 0;
    syncOverlay();
  }

  state.handsCtl = {
    start, stop: teardown,
    get active() { return active; },
    get video() { return video; },
    get showOverlay() { return showOverlay; },
    set showOverlay(v) { showOverlay = !!v; syncOverlay(); },
  };

  function detect() {
    if (!video || video.readyState < 2 || video.currentTime === lastVideoTime) return false;
    lastVideoTime = video.currentTime;
    const ts = performance.now();
    frameNo++;
    try {
      const r = handLm.detectForVideo(video, ts);
      hands = (r.landmarks || []).map(lm => ({ raw: lm, pts: lm.map(p => state.fromNormalized(p.x, p.y)) }));
    } catch (e) { console.warn('hands: detect failed', e); hands = []; }
    if (faceLm && frameNo % 2 === 0) {
      try { const r = faceLm.detectForVideo(video, ts); face = r.faceLandmarks?.[0] ? { raw: r.faceLandmarks[0] } : null; }
      catch (e) { console.warn('hands: face detect failed', e); face = null; }
    }
    return true;
  }

  // match current hands to previous slots by wrist proximity, update smoothed velocities
  function track() {
    const now = performance.now();
    const used = new Set();
    const next = hands.map(h => {
      let best = -1, bd = 0.5;
      tracks.forEach((t, i) => {
        if (used.has(i)) return;
        const d = Math.hypot(t.pts[0].x - h.pts[0].x, t.pts[0].y - h.pts[0].y);
        if (d < bd) { bd = d; best = i; }
      });
      if (best < 0) return { pts: h.pts.map(p => ({ ...p })), vel: h.pts.map(() => ({ x: 0, y: 0 })), t: now };
      used.add(best);
      const t = tracks[best], k = 0.5;
      const step = Math.min(0.2, Math.max((now - t.t) / 1000, 1 / 120)); t.t = now;
      t.vel = h.pts.map((p, i) => ({
        x: t.vel[i].x * (1 - k) + (p.x - t.pts[i].x) / step * k,
        y: t.vel[i].y * (1 - k) + (p.y - t.pts[i].y) / step * k,
      }));
      t.pts = h.pts.map(p => ({ ...p }));
      return t;
    });
    tracks.length = 0; tracks.push(...next);
  }

  // Grab tuning: hysteresis (enter tighter than exit) so grabs don't flicker and drop grains.
  const PINCH_ON = 0.3, PINCH_OFF = 0.45;      // thumb–index distance / hand size
  const FIST_ON = [0.9, 0.75], FIST_OFF = [1.1, 0.95]; // [thumb, other fingers] tip–palm / hand size
  const GRAB_MAX_SPEED = 6, GRAB_SMOOTH = 12;   // world units/s, EMA rate (1/s)

  function grabVel(t, vx, vy, dt) {
    const g = t.gv || (t.gv = { x: vx, y: vy });
    const k = 1 - Math.exp(-dt * GRAB_SMOOTH);
    g.x += (vx - g.x) * k; g.y += (vy - g.y) * k;
    const sp = Math.hypot(g.x, g.y);
    const c = sp > GRAB_MAX_SPEED ? GRAB_MAX_SPEED / sp : 1;
    return { dx: g.x * c, dy: g.y * c };
  }

  function handForces(t, dt) {
    const F = state.forces, P = t.pts, V = t.vel;
    const dist = (a, b) => Math.hypot(P[a].x - P[b].x, P[a].y - P[b].y);
    const size = Math.max(1e-3, dist(0, 9)); // wrist -> middle knuckle
    let cx = 0, cy = 0, vx = 0, vy = 0;
    for (const i of PALM) { cx += P[i].x; cy += P[i].y; vx += V[i].x; vy += V[i].y; }
    cx /= 5; cy /= 5; vx /= 5; vy /= 5;
    const tipToPalm = TIPS.map(i => Math.hypot(P[i].x - cx, P[i].y - cy) / size);
    const fistTh = t.fist ? FIST_OFF : FIST_ON;
    t.fist = tipToPalm.every((d, j) => d < fistTh[j === 0 ? 0 : 1]);
    const pinchD = dist(4, 8) / size;
    t.pinch = !t.fist && pinchD < (t.pinch ? PINCH_OFF : PINCH_ON);
    if (!t.fist && !t.pinch) t.gv = null; // fresh smoothing on the next grab
    if (t.fist) {
      F.push({ x: cx, y: cy, radius: 0.3, strength: 1, kind: 'grab', ...grabVel(t, vx, vy, dt) });
      return;
    }
    if (t.pinch) {
      const mx = (P[4].x + P[8].x) / 2, my = (P[4].y + P[8].y) / 2;
      F.push({ x: mx, y: my, radius: 0.18, strength: 1, kind: 'grab',
        ...grabVel(t, (V[4].x + V[8].x) / 2, (V[4].y + V[8].y) / 2, dt) });
      return; // no fingertip pushes while grabbing: they'd scatter the held patch
    }
    for (const i of TIPS) F.push({ x: P[i].x, y: P[i].y, radius: 0.09, strength: 35, kind: 'push', dx: V[i].x, dy: V[i].y });
    const open = tipToPalm.slice(1).every(d => d > 1.3);
    if (open && Math.hypot(vx, vy) > 1.2) F.push({ x: cx, y: cy, radius: 0.35, strength: 6, kind: 'blow', dx: vx, dy: vy });
  }

  function headForces(dt) {
    let target = 0;
    if (face) {
      const L = face.raw;
      // mirror x like fromNormalized so tilting toward screen-right blows right
      const ex = (1 - L[EYE_R].x) - (1 - L[EYE_L].x), ey = L[EYE_R].y - L[EYE_L].y;
      let roll = Math.atan2(ey, ex); // radians, 0 = level
      if (roll > Math.PI / 2) roll -= Math.PI; else if (roll < -Math.PI / 2) roll += Math.PI;
      const dead = 0.06;
      const r = Math.sign(roll) * Math.max(0, Math.abs(roll) - dead);
      target = Math.max(-3, Math.min(3, -r * 9));
      const faceH = Math.max(1e-3, Math.hypot(L[FOREHEAD].x - L[CHIN].x, L[FOREHEAD].y - L[CHIN].y));
      const mouth = Math.hypot(L[LIP_UP].x - L[LIP_LO].x, L[LIP_UP].y - L[LIP_LO].y) / faceH;
      const open = mouth > (mouthWasOpen ? 0.08 : 0.12); // hysteresis
      if (open && !mouthWasOpen && mouthCooldown <= 0) {
        const m = state.fromNormalized((L[LIP_UP].x + L[LIP_LO].x) / 2, (L[LIP_UP].y + L[LIP_LO].y) / 2);
        bursts.push({ x: m.x, y: m.y, age: 0 });
        mouthCooldown = 0.6;
      }
      mouthWasOpen = open;
    } else mouthWasOpen = false;
    wind += (target - wind) * (1 - Math.exp(-dt * 4));
    if (Math.abs(wind) < 1e-3 && !face) wind = 0;
    state.global.wind.x = wind;
    mouthCooldown -= dt;
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.age += dt;
      if (b.age > 0.2) { bursts.splice(i, 1); continue; }
      state.forces.push({ x: b.x, y: b.y, radius: 0.4, strength: 250 * (1 - b.age / 0.2), kind: 'push' });
    }
  }

  function draw(fresh) {
    if (!showOverlay || !ctx || !fresh) return;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    // canvas is mirrored by CSS like the video, so draw in raw normalized coords
    ctx.lineWidth = 1.5;
    for (const hd of hands) {
      ctx.strokeStyle = 'rgba(120,220,255,.8)';
      ctx.beginPath();
      for (const [a, b] of HAND_LINKS) { ctx.moveTo(hd.raw[a].x * w, hd.raw[a].y * h); ctx.lineTo(hd.raw[b].x * w, hd.raw[b].y * h); }
      ctx.stroke();
      hd.raw.forEach((p, i) => {
        ctx.fillStyle = TIPS.includes(i) ? '#ffd166' : '#ffffff';
        ctx.beginPath(); ctx.arc(p.x * w, p.y * h, TIPS.includes(i) ? 3.5 : 2, 0, Math.PI * 2); ctx.fill();
      });
    }
    if (face) {
      ctx.fillStyle = 'rgba(255,140,200,.9)';
      for (const i of [EYE_L, EYE_R, LIP_UP, LIP_LO, FOREHEAD, CHIN]) {
        const p = face.raw[i]; ctx.beginPath(); ctx.arc(p.x * w, p.y * h, 2.5, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  return {
    update(dt) {
      if (!active) return;
      const fresh = detect();
      if (fresh) track();
      // decay velocities between detections so stale motion doesn't keep pushing
      if (!fresh) for (const t of tracks) for (const v of t.vel) { v.x *= Math.exp(-dt * 8); v.y *= Math.exp(-dt * 8); }
      for (const t of tracks.slice(0, 2)) handForces(t, dt); // ≤ 6 forces per hand
      headForces(dt);
      draw(fresh);
    },
  };
}
