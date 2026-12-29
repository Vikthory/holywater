// Orbit camera around the scene centre. World: x right, y up, z toward the viewer.
// At yaw 0 / pitch 0 / zoom 1 the picture fills the screen exactly like a flat 2D view.
const D = 2.4; // camera distance; fov is chosen so y in [-1, 1] fills the screen at z = 0

const mul = (a, b) => { // column-major 4x4
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
};
const persp = (aspect, n, f) => {
  const t = D; // = 1 / tan(fov / 2) with tan(fov / 2) = 1 / D
  return new Float32Array([t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]);
};
const rotX = a => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); };
const rotY = a => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); };
const rotZ = a => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); };
const move = z => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1]);
const apply = (m, x, y, z, w) => [0, 1, 2, 3].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r] * w);

function invert(m) { // generic 4x4 inverse
  const inv = new Float32Array(16), a = m;
  inv[0] = a[5]*a[10]*a[15]-a[5]*a[11]*a[14]-a[9]*a[6]*a[15]+a[9]*a[7]*a[14]+a[13]*a[6]*a[11]-a[13]*a[7]*a[10];
  inv[4] = -a[4]*a[10]*a[15]+a[4]*a[11]*a[14]+a[8]*a[6]*a[15]-a[8]*a[7]*a[14]-a[12]*a[6]*a[11]+a[12]*a[7]*a[10];
  inv[8] = a[4]*a[9]*a[15]-a[4]*a[11]*a[13]-a[8]*a[5]*a[15]+a[8]*a[7]*a[13]+a[12]*a[5]*a[11]-a[12]*a[7]*a[9];
  inv[12] = -a[4]*a[9]*a[14]+a[4]*a[10]*a[13]+a[8]*a[5]*a[14]-a[8]*a[6]*a[13]-a[12]*a[5]*a[10]+a[12]*a[6]*a[9];
  inv[1] = -a[1]*a[10]*a[15]+a[1]*a[11]*a[14]+a[9]*a[2]*a[15]-a[9]*a[3]*a[14]-a[13]*a[2]*a[11]+a[13]*a[3]*a[10];
  inv[5] = a[0]*a[10]*a[15]-a[0]*a[11]*a[14]-a[8]*a[2]*a[15]+a[8]*a[3]*a[14]+a[12]*a[2]*a[11]-a[12]*a[3]*a[10];
  inv[9] = -a[0]*a[9]*a[15]+a[0]*a[11]*a[13]+a[8]*a[1]*a[15]-a[8]*a[3]*a[13]-a[12]*a[1]*a[11]+a[12]*a[3]*a[9];
  inv[13] = a[0]*a[9]*a[14]-a[0]*a[10]*a[13]-a[8]*a[1]*a[14]+a[8]*a[2]*a[13]+a[12]*a[1]*a[10]-a[12]*a[2]*a[9];
  inv[2] = a[1]*a[6]*a[15]-a[1]*a[7]*a[14]-a[5]*a[2]*a[15]+a[5]*a[3]*a[14]+a[13]*a[2]*a[7]-a[13]*a[3]*a[6];
  inv[6] = -a[0]*a[6]*a[15]+a[0]*a[7]*a[14]+a[4]*a[2]*a[15]-a[4]*a[3]*a[14]-a[12]*a[2]*a[7]+a[12]*a[3]*a[6];
  inv[10] = a[0]*a[5]*a[15]-a[0]*a[7]*a[13]-a[4]*a[1]*a[15]+a[4]*a[3]*a[13]+a[12]*a[1]*a[7]-a[12]*a[3]*a[5];
  inv[14] = -a[0]*a[5]*a[14]+a[0]*a[6]*a[13]+a[4]*a[1]*a[14]-a[4]*a[2]*a[13]-a[12]*a[1]*a[6]+a[12]*a[2]*a[5];
  inv[3] = -a[1]*a[6]*a[11]+a[1]*a[7]*a[10]+a[5]*a[2]*a[11]-a[5]*a[3]*a[10]-a[9]*a[2]*a[7]+a[9]*a[3]*a[6];
  inv[7] = a[0]*a[6]*a[11]-a[0]*a[7]*a[10]-a[4]*a[2]*a[11]+a[4]*a[3]*a[10]+a[8]*a[2]*a[7]-a[8]*a[3]*a[6];
  inv[11] = -a[0]*a[5]*a[11]+a[0]*a[7]*a[9]+a[4]*a[1]*a[11]-a[4]*a[3]*a[9]-a[8]*a[1]*a[7]+a[8]*a[3]*a[5];
  inv[15] = a[0]*a[5]*a[10]-a[0]*a[6]*a[9]-a[4]*a[1]*a[10]+a[4]*a[2]*a[9]+a[8]*a[1]*a[6]-a[8]*a[2]*a[5];
  const det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
  for (let i = 0; i < 16; i++) inv[i] /= det || 1;
  return inv;
}

export function createCamera(state) {
  const g = state.global;
  let yaw = 0, pitch = 0, zoom = 1, t = 0;
  const cam = { mvp: new Float32Array(16), inv: new Float32Array(16), forward: [0, 0, -1], distance: D, on: true };
  state.camera = cam;
  state.lastInteract = -10;

  const point = (nx, ny, z) => { const a = apply(cam.inv, nx, ny, z, 1); return [a[0] / a[3], a[1] / a[3], a[2] / a[3]]; };
  // screen NDC (-1..1) -> world point on the camera-facing plane through the centre
  cam.unproject = (nx, ny) => {
    const p = point(nx, ny, -1), q = point(nx, ny, 1), f = cam.forward;
    const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const den = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
    const k = Math.abs(den) < 1e-9 ? 0 : -(p[0] * f[0] + p[1] * f[1] + p[2] * f[2]) / den;
    return { x: p[0] + d[0] * k, y: p[1] + d[1] * k, z: p[2] + d[2] * k };
  };

  return {
    update(dt) {
      t += dt;
      const idle = g.orbit && state.time - state.lastInteract > 4; // drift slowly when nobody's touching
      const sway = idle ? Math.sin(t * 0.2) * 12 : 0, bob = idle ? Math.sin(t * 0.13) * 4 : 0;
      const k = 1 - Math.exp(-dt * 6);
      yaw += (((g.yaw ?? 0) + sway) * Math.PI / 180 - yaw) * k;
      pitch += (((g.pitch ?? 0) + bob) * Math.PI / 180 - pitch) * k;
      zoom += ((g.zoom ?? 1) - zoom) * k;
      cam.mvp = mul(persp(state.view.aspect, 0.05, 30), mul(move(-D * zoom), mul(rotX(pitch), rotY(yaw))));
      cam.inv = invert(cam.mvp);
      const p = point(0, 0, -1), q = point(0, 0, 1), d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      const l = Math.hypot(...d) || 1;
      cam.forward = d.map(v => v / l);
    },
  };
}
