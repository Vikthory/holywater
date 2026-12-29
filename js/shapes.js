// Builds each grain's 3D home position from the picture, its depth map and the chosen shape.
// Grid row j = 0 is the BOTTOM of the picture (the sim's uv.y = 0); pixel rows come top-down.
export const SHAPES = ['flat', 'relief', 'slab', 'globe', 'curve'];

const hash = (i, j) => { const s = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453; return s - Math.floor(s); };

export function buildHomes({ w, h, imgW, imgH, pixels, depth, shape = 'relief', relief = 0.5, cutout = 0 }) {
  const out = new Float32Array(w * h * 4);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const T = 0.12 + relief * 0.5;                 // slab thickness
  const arc = 1.6, R = imgW / arc;               // curve
  const G = imgH * 0.5;                           // globe radius
  for (let j = 0; j < h; j++) {
    const v = (j + 0.5) / h, Y = (v - 0.5) * imgH;
    for (let i = 0; i < w; i++) {
      const k = j * w + i, src = ((h - 1 - j) * w + i) * 4;
      const lum = (0.3 * pixels[src] + 0.59 * pixels[src + 1] + 0.11 * pixels[src + 2]) / 255;
      const mask = pixels[src + 3] > 12 && lum >= cutout ? 1 : 0;
      const u = (i + 0.5) / w, X = (u - 0.5) * imgW;
      const d = depth ? depth[src] / 255 - 0.5 : 0;  // -0.5 (far) .. 0.5 (near)
      let x = X, y = Y, z = 0;
      switch (shape) {
        case 'relief': z = d * relief; break;
        case 'slab': {
          const r = hash(i, j); // 60% of grains coat the front, the rest fill the body so it reads solid from the side
          z = r < 0.6 ? T / 2 + d * relief * 0.3 : -T / 2 + ((r - 0.6) / 0.4) * T;
          break;
        }
        case 'globe': {
          const lon = (u - 0.5) * 2 * Math.PI * 0.999, lat = (v - 0.5) * Math.PI;
          const rr = G * (1 + d * relief * 0.3);
          x = rr * Math.cos(lat) * Math.sin(lon); y = rr * Math.sin(lat); z = rr * Math.cos(lat) * Math.cos(lon);
          break;
        }
        case 'curve': {
          const a = (u - 0.5) * arc;
          x = R * Math.sin(a); z = R * (Math.cos(a) - 1) + R * (1 - Math.cos(arc / 2)) / 2 + d * relief;
          break;
        }
      }
      out[k * 4] = x; out[k * 4 + 1] = y; out[k * 4 + 2] = z; out[k * 4 + 3] = mask;
      if (mask) {
        if (x < lo[0]) lo[0] = x; if (y < lo[1]) lo[1] = y; if (z < lo[2]) lo[2] = z;
        if (x > hi[0]) hi[0] = x; if (y > hi[1]) hi[1] = y; if (z > hi[2]) hi[2] = z;
      }
    }
  }
  if (!isFinite(lo[0])) lo.fill(0), hi.fill(0);
  // containment box: a margin around the shape, so thrown grains stay in the scene
  const box = [0, 1, 2].map(a => Math.max(Math.abs(lo[a]), Math.abs(hi[a])) * 1.25 + 0.15);
  box[2] = Math.max(box[2], 0.45);
  return { homes: out, box };
}
