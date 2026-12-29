// Mouse/touch + keyboard. Writes into state.forces every frame (see PLAN.md "contract").
// drag = grab · right-drag = orbit the view · ctrl/cmd-drag = push · shift-drag = pull · alt-drag = swirl
// wheel = zoom · shift+wheel = brush size
import { SHAPES } from './shapes.js';

export function createInput(state, canvas) {
  const g = state.global;
  const pointers = new Map(); // pointerId -> { cx, cy, x, y, z, fx, fy, fz, vx, vy, vz, kind }
  const splashes = [];        // { x, y, z, age }
  let lastClient = { cx: innerWidth / 2, cy: innerHeight / 2 };
  let savedSpring = g.spring;
  const touch = () => { state.lastInteract = state.time; };

  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    touch();
    const kind = e.button === 2 || e.button === 1 ? 'orbit' : e.ctrlKey || e.metaKey ? 'push' : e.shiftKey ? 'pull' : e.altKey ? 'swirl' : 'grab';
    const w = state.toWorld(e.clientX, e.clientY);
    pointers.set(e.pointerId, { cx: e.clientX, cy: e.clientY, ...w, fx: w.x, fy: w.y, fz: w.z, vx: 0, vy: 0, vz: 0, kind });
  });
  canvas.addEventListener('pointermove', e => {
    lastClient = { cx: e.clientX, cy: e.clientY };
    const p = pointers.get(e.pointerId);
    if (!p) return;
    touch();
    if (p.kind === 'orbit') {
      g.yaw = (g.yaw ?? 0) + (e.clientX - p.cx) * 0.3;
      g.pitch = Math.max(-80, Math.min(80, (g.pitch ?? 0) + (e.clientY - p.cy) * 0.3));
    }
    p.cx = e.clientX; p.cy = e.clientY;
  });
  const up = e => pointers.delete(e.pointerId);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    touch();
    if (e.shiftKey) g.brush = Math.min(0.6, Math.max(0.03, g.brush * Math.exp(-(e.deltaY || e.deltaX) * 0.001)));
    else g.zoom = Math.min(3, Math.max(0.4, (g.zoom ?? 1) * Math.exp(e.deltaY * 0.001)));
  }, { passive: false });

  const actions = {
    splash: () => { const w = state.toWorld(lastClient.cx, lastClient.cy); splashes.push({ ...w, age: 0 }); },
    gravity: () => {
      if (g.gravity > 0) { g.gravity = 0; g.spring = savedSpring || 8; }
      else { savedSpring = g.spring || savedSpring; g.gravity = 2.5; g.spring = 0; }
    },
    scatter: () => { state.impulses.scatter = 3; },
    blowAway: (s = 1) => { state.impulses.blast = 5 * s; },
    reassemble: () => { g.gravity = 0; g.spring = savedSpring || 8; },
    hide: () => document.body.classList.toggle('hide'),
    shape: (name) => { // no name = next shape
      g.shape = name || SHAPES[(SHAPES.indexOf(g.shape) + 1) % SHAPES.length];
      state.rebuild?.(); state.refreshDepth?.();
    },
    film: () => { g.film = !g.film; },
    resetView: () => { g.yaw = 0; g.pitch = 12; g.zoom = 1.7; },
  };
  state.actions = actions;

  addEventListener('keydown', e => {
    if (e.target.closest?.('input, textarea, select')) return;
    const map = { ' ': 'splash', g: 'gravity', s: 'scatter', b: 'blowAway', r: 'reassemble', h: 'hide', d: 'shape', f: 'film', v: 'resetView' };
    const a = map[e.key.toLowerCase()];
    if (a && !e.metaKey && !e.ctrlKey) { e.preventDefault(); actions[a](); }
  });

  return {
    update(dt) {
      for (const p of pointers.values()) {
        if (p.kind === 'orbit') continue;
        // re-project every frame (the camera may be moving) and turn displacement into velocity,
        // so grabbed grains follow the cursor exactly at any frame rate
        Object.assign(p, state.toWorld(p.cx, p.cy));
        const k = p.kind === 'grab' ? 0.8 : 0.5;
        p.vx += ((p.x - p.fx) / dt - p.vx) * k; p.vy += ((p.y - p.fy) / dt - p.vy) * k; p.vz += ((p.z - p.fz) / dt - p.vz) * k;
        p.fx = p.x; p.fy = p.y; p.fz = p.z;
        state.forces.push({ x: p.x, y: p.y, z: p.z, radius: g.brush, strength: p.kind === 'grab' ? 1 : 40, kind: p.kind, dx: p.vx, dy: p.vy, dz: p.vz });
      }
      for (let i = splashes.length - 1; i >= 0; i--) {
        const s = splashes[i];
        s.age += dt;
        if (s.age > 0.25) { splashes.splice(i, 1); continue; }
        state.forces.push({ x: s.x, y: s.y, z: s.z, radius: 0.45, strength: 400 * (1 - s.age / 0.25), kind: 'push' });
      }
    },
  };
}
