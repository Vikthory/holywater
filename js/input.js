// Mouse/touch + keyboard. Writes into state.forces every frame (see PLAN.md "contract").
export function createInput(state, canvas) {
  const g = state.global;
  const pointers = new Map(); // pointerId -> { x, y, vx, vy, t, kind }
  const splashes = [];        // { x, y, age }
  let last = { x: 0, y: 0 };
  let savedSpring = g.spring;

  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    const kind = e.shiftKey ? 'pull' : e.altKey ? 'swirl' : e.button === 2 ? 'push' : 'grab';
    const w = state.toWorld(e.clientX, e.clientY);
    pointers.set(e.pointerId, { ...w, fx: w.x, fy: w.y, vx: 0, vy: 0, kind });
    last = w;
  });
  canvas.addEventListener('pointermove', e => {
    const w = state.toWorld(e.clientX, e.clientY);
    last = w;
    const p = pointers.get(e.pointerId);
    if (!p) return;
    Object.assign(p, w); // velocity is worked out per sim frame in update(), so grabs track the cursor at any fps
  });
  const up = e => pointers.delete(e.pointerId);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    g.brush = Math.min(0.6, Math.max(0.03, g.brush * Math.exp(-e.deltaY * 0.001)));
  }, { passive: false });

  const actions = {
    splash: (x = last.x, y = last.y) => splashes.push({ x, y, age: 0 }),
    gravity: () => {
      if (g.gravity > 0) { g.gravity = 0; g.spring = savedSpring || 8; }
      else { savedSpring = g.spring || savedSpring; g.gravity = 2.5; g.spring = 0; }
    },
    scatter: () => { state.impulses.scatter = 3; },
    reassemble: () => { g.gravity = 0; g.spring = savedSpring || 8; },
    hide: () => document.body.classList.toggle('hide'),
    view3d: () => { g.view3d = !g.view3d; if (g.view3d) state.refreshDepth?.(); },
  };
  state.actions = actions;

  addEventListener('keydown', e => {
    if (e.target.closest?.('input, textarea, select')) return;
    const map = { ' ': 'splash', g: 'gravity', s: 'scatter', r: 'reassemble', h: 'hide', d: 'view3d' };
    const a = map[e.key.toLowerCase()];
    if (a) { e.preventDefault(); actions[a](); }
  });

  return {
    update(dt) {
      for (const p of pointers.values()) {
        // displacement since last frame / sim dt = exactly how far grabbed grains must move this frame
        const k = p.kind === 'grab' ? 0.8 : 0.5;
        p.vx += ((p.x - p.fx) / dt - p.vx) * k; p.vy += ((p.y - p.fy) / dt - p.vy) * k;
        p.fx = p.x; p.fy = p.y;
        state.forces.push({ x: p.x, y: p.y, radius: g.brush, strength: p.kind === 'grab' ? 1 : 40, kind: p.kind, dx: p.vx, dy: p.vy });
      }
      for (let i = splashes.length - 1; i >= 0; i--) {
        const s = splashes[i];
        s.age += dt;
        if (s.age > 0.25) { splashes.splice(i, 1); continue; }
        state.forces.push({ x: s.x, y: s.y, radius: 0.45, strength: 400 * (1 - s.age / 0.25), kind: 'push' });
      }
    },
  };
}
