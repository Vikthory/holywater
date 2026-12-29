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
body.hide .hw-cam{display:none}
.hw-hands{position:fixed;inset:0;width:100%;height:100%;pointer-events:none}`;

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
  let hands = [];     // last detection: [{ pts:[{x,y,z}] world, raw:[{x,y}] normalized }]
  let face = null;    // { raw: [...] } normalized
  const tracks = [];  // per-hand slot smoothing: { pts:[{x,y,z}], vel:[{x,y,z}], raw, t, marks }
  const ghosts = [];  // markers of lost hands, fading out: { marks, fade }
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
        ensureOverlay(); ensureMarkers();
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
    hands = []; face = null; tracks.length = 0; ghosts.length = 0; bursts.length = 0;
    spreadHist.length = 0; blowArmed = false;
    removeMarkers();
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

  const to3 = (p) => ({ x: p.x, y: p.y, z: Number.isFinite(p.z) ? p.z : 0 });
  const world = (nx, ny) => to3(state.fromNormalized(nx, ny));

  function detect() {
    if (!video || video.readyState < 2 || video.currentTime === lastVideoTime) return false;
    lastVideoTime = video.currentTime;
    const ts = performance.now();
    frameNo++;
    try {
      const r = handLm.detectForVideo(video, ts);
      hands = (r.landmarks || []).map(lm => ({ raw: lm, pts: lm.map(p => world(p.x, p.y)) }));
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
        const d = Math.hypot(t.pts[0].x - h.pts[0].x, t.pts[0].y - h.pts[0].y, t.pts[0].z - h.pts[0].z);
        if (d < bd) { bd = d; best = i; }
      });
      if (best < 0) return { pts: h.pts.map(p => ({ ...p })), vel: h.pts.map(() => ({ x: 0, y: 0, z: 0 })), raw: h.raw, t: now, marks: [] };
      used.add(best);
      const t = tracks[best], k = 0.5;
      const step = Math.min(0.2, Math.max((now - t.t) / 1000, 1 / 120)); t.t = now;
      t.vel = h.pts.map((p, i) => ({
        x: t.vel[i].x * (1 - k) + (p.x - t.pts[i].x) / step * k,
        y: t.vel[i].y * (1 - k) + (p.y - t.pts[i].y) / step * k,
        z: t.vel[i].z * (1 - k) + (p.z - t.pts[i].z) / step * k,
      }));
      t.pts = h.pts.map(p => ({ ...p }));
      t.raw = h.raw;
      return t;
    });
    tracks.forEach((t, i) => { if (!used.has(i) && t.marks?.length) ghosts.push({ marks: t.marks, fade: 1 }); });
    tracks.length = 0; tracks.push(...next);
  }

  // Grab tuning: hysteresis (enter tighter than exit) so grabs don't flicker and drop grains.
  const PINCH_ON = 0.3, PINCH_OFF = 0.45;      // thumb–index distance / hand size
  const FIST_ON = [0.9, 0.75], FIST_OFF = [1.1, 0.95]; // [thumb, other fingers] tip–palm / hand size
  const GRAB_MAX_SPEED = 6, GRAB_SMOOTH = 12;   // world units/s, EMA rate (1/s)

  function grabVel(t, v, dt) {
    const g = t.gv || (t.gv = { ...v });
    const k = 1 - Math.exp(-dt * GRAB_SMOOTH);
    g.x += (v.x - g.x) * k; g.y += (v.y - g.y) * k; g.z += (v.z - g.z) * k;
    const sp = Math.hypot(g.x, g.y, g.z);
    const c = sp > GRAB_MAX_SPEED ? GRAB_MAX_SPEED / sp : 1;
    return { dx: g.x * c, dy: g.y * c, dz: g.z * c };
  }
  const avg = (A, idx) => {
    const o = { x: 0, y: 0, z: 0 };
    for (const i of idx) { o.x += A[i].x; o.y += A[i].y; o.z += A[i].z; }
    o.x /= idx.length; o.y /= idx.length; o.z /= idx.length; return o;
  };
  const len3 = (v) => Math.hypot(v.x, v.y, v.z);

  function handForces(t, dt) {
    const F = state.forces, P = t.pts, V = t.vel, R = t.raw;
    const dist = (a, b) => Math.hypot(P[a].x - P[b].x, P[a].y - P[b].y, P[a].z - P[b].z);
    const size = Math.max(1e-3, dist(0, 9)); // wrist -> middle knuckle
    const c = avg(P, PALM), v = avg(V, PALM);
    const tipToPalm = TIPS.map(i => Math.hypot(P[i].x - c.x, P[i].y - c.y, P[i].z - c.z) / size);
    const marks = t.marks = []; // overlay markers in normalized coords: { nx, ny, ring }
    const fistTh = t.fist ? FIST_OFF : FIST_ON;
    t.fist = tipToPalm.every((d, j) => d < fistTh[j === 0 ? 0 : 1]);
    const pinchD = dist(4, 8) / size;
    t.pinch = !t.fist && pinchD < (t.pinch ? PINCH_OFF : PINCH_ON);
    if (!t.fist && !t.pinch) t.gv = null; // fresh smoothing on the next grab
    if (t.fist) {
      F.push({ x: c.x, y: c.y, z: c.z, radius: 0.3, strength: 1, kind: 'grab', ...grabVel(t, v, dt) });
      if (R) { const r = avg(R.map(to3), PALM); marks.push({ nx: r.x, ny: r.y, ring: true }); }
      return;
    }
    if (t.pinch) {
      const m = avg(P, [4, 8]);
      F.push({ x: m.x, y: m.y, z: m.z, radius: 0.18, strength: 1, kind: 'grab', ...grabVel(t, avg(V, [4, 8]), dt) });
      if (R) marks.push({ nx: (R[4].x + R[8].x) / 2, ny: (R[4].y + R[8].y) / 2, ring: true });
      return; // no fingertip pushes while grabbing: they'd scatter the held patch
    }
    for (const i of TIPS) {
      F.push({ x: P[i].x, y: P[i].y, z: P[i].z, radius: 0.09, strength: 35, kind: 'push', dx: V[i].x, dy: V[i].y, dz: V[i].z });
      if (R) marks.push({ nx: R[i].x, ny: R[i].y, ring: false });
    }
    const open = tipToPalm.slice(1).every(d => d > 1.3);
    if (open && len3(v) > 1.2) F.push({ x: c.x, y: c.y, z: c.z, radius: 0.35, strength: 6, kind: 'blow', dx: v.x, dy: v.y, dz: v.z });
  }

  // Two-hand "blow it all away": palms pulled apart fast (normalized screen coords).
  const BLOW_SPREAD = 0.3, BLOW_WINDOW = 0.4, BLOW_REARM = 0.12, BLOW_COOLDOWN = 1.5;
  const spreadHist = []; // { t, d } while two hands are tracked
  let blowArmed = false, blowCooldown = 0;
  function twoHandGesture(fresh, dt) {
    blowCooldown -= dt;
    if (!fresh) return;
    if (hands.length < 2) { spreadHist.length = 0; blowArmed = false; return; }
    const now = performance.now() / 1000;
    const a = avg(hands[0].raw.map(to3), PALM), b = avg(hands[1].raw.map(to3), PALM);
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    spreadHist.push({ t: now, d });
    while (spreadHist.length && now - spreadHist[0].t > BLOW_WINDOW) spreadHist.shift();
    let min = d; for (const h of spreadHist) min = Math.min(min, h.d);
    const gain = d - min;
    if (gain < BLOW_REARM) blowArmed = true; // must settle before the next fire (hysteresis)
    if (blowArmed && gain > BLOW_SPREAD && spreadHist.length >= 3 && blowCooldown <= 0) {
      blowArmed = false; blowCooldown = BLOW_COOLDOWN;
      state.actions?.blowAway?.(1);
    }
  }

  // Fullscreen marker overlay: soft white dots/rings where the hands touch the sand.
  let mk = null, mkCtx = null;
  function ensureMarkers() {
    if (mk) return;
    mk = document.createElement('canvas'); mk.className = 'hw-hands';
    mkCtx = mk.getContext('2d');
    const gl = document.getElementById('gl');
    if (gl?.parentNode) gl.after(mk); else document.body.prepend(mk); // DOM order keeps it under #hud/#ui
  }
  function removeMarkers() { mk?.remove(); mk = mkCtx = null; }
  function drawMarkers(dt) {
    if (!mk) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3), W = innerWidth, H = innerHeight;
    const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
    if (mk.width !== pw || mk.height !== ph) { mk.width = pw; mk.height = ph; }
    const c = mkCtx;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, pw, ph);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let i = ghosts.length - 1; i >= 0; i--) { ghosts[i].fade -= dt / 0.3; if (ghosts[i].fade <= 0) ghosts.splice(i, 1); }
    const sets = tracks.slice(0, 2).map(t => ({ marks: t.marks || [], fade: 1 })).concat(ghosts);
    const mirror = true;
    c.shadowColor = 'rgba(255,255,255,.9)';
    for (const s of sets) for (const m of s.marks) {
      const x = (mirror ? 1 - m.nx : m.nx) * W, y = m.ny * H;
      c.globalAlpha = Math.max(0, s.fade);
      c.beginPath();
      if (m.ring) {
        c.shadowBlur = 12; c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 2;
        c.arc(x, y, 14, 0, Math.PI * 2); c.stroke();
      } else {
        c.shadowBlur = 10; c.fillStyle = 'rgba(255,255,255,.9)';
        c.arc(x, y, 5, 0, Math.PI * 2); c.fill();
      }
    }
    c.globalAlpha = 1; c.shadowBlur = 0;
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
        bursts.push({ ...to3(m), age: 0 });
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
      state.forces.push({ x: b.x, y: b.y, z: b.z, radius: 0.4, strength: 250 * (1 - b.age / 0.2), kind: 'push' });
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
      if (!fresh) { const k = Math.exp(-dt * 8); for (const t of tracks) for (const v of t.vel) { v.x *= k; v.y *= k; v.z *= k; } }
      for (const t of tracks.slice(0, 2)) handForces(t, dt); // ≤ 6 forces per hand
      twoHandGesture(fresh, dt);
      headForces(dt);
      draw(fresh);
      drawMarkers(dt);
    },
  };
}
