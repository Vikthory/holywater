// True-3D GPU grain simulation.
// Each grain is one texel in three float textures: position (xyz), velocity (xyz) and home (xyz + mask).
// Homes come from shapes.js (picture + depth + shape). A step pass writes position and velocity at once (MRT).
const MAX_FORCES = 16;
const KIND = { push: 0, pull: 1, swirl: 2, blow: 3, grab: 4 };

const QUAD_VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

const STEP_FS = `#version 300 es
precision highp float;
uniform sampler2D uPos, uVel, uHome, uGPos, uGVel, uGHome;
uniform vec2 uGrid;
uniform vec3 uBox, uWind, uView;   // uView: camera forward (forces act on what's under the cursor along it)
uniform float uDt, uTime, uSpring, uDamping, uGravity, uNoise, uScatter, uGrouping, uClump, uBeat, uMusic, uBlast, uWalls;
uniform int uForceCount;
uniform vec4 uFA[${MAX_FORCES}]; // x, y, z, radius
uniform vec4 uFB[${MAX_FORCES}]; // kind, strength
uniform vec4 uFC[${MAX_FORCES}]; // dx, dy, dz (grabber velocity)
uniform vec4 uAudio;             // level, bass, mid, high
layout(location = 0) out vec4 oPos;
layout(location = 1) out vec4 oVel;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
vec2 curl(vec2 p){
  float e = .05;
  return vec2(vnoise(p + vec2(0, e)) - vnoise(p - vec2(0, e)), vnoise(p - vec2(e, 0)) - vnoise(p + vec2(e, 0))) / (2. * e);
}
vec3 curl3(vec3 p){ return vec3(curl(p.xy + p.z * .7), curl(p.zx * 1.3 + 5.1).x); }

void main(){
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec2 uv = (vec2(ij) + .5) / uGrid;
  vec4 P = texelFetch(uPos, ij, 0), V = texelFetch(uVel, ij, 0), H = texelFetch(uHome, ij, 0);
  if (H.w < .5) { oPos = P; oVel = V; return; } // cut-out grain
  vec3 p = P.xyz, v = V.xyz, home = H.xyz;
  float rnd = hash(vec2(ij) + .17);

  float held = 0.;
  vec3 holdVel = vec3(0), f = vec3(0);
  for (int i = 0; i < ${MAX_FORCES}; i++) {
    if (i >= uForceCount) break;
    vec4 A = uFA[i], B = uFB[i], C = uFC[i];
    vec3 d = p - A.xyz;
    vec3 dp = d - uView * dot(d, uView);  // distance from the ray under the cursor
    float r2 = dot(dp, dp);
    float fall = exp(-r2 / (A.w * A.w));
    vec3 n = dp * inversesqrt(r2 + 1e-6);
    int kind = int(B.x + .5);
    float s = B.y;
    if (kind == 0)      f += (n * s + C.xyz * 10.) * fall;
    else if (kind == 1) f -= n * s * fall * smoothstep(0., A.w * .3, sqrt(r2));
    else if (kind == 2) f += (cross(uView, n) * s - n * s * .15) * fall;
    else if (kind == 3) f += C.xyz * s * fall;
    else { float h = clamp(s * fall * 1.6, 0., 1.); holdVel += C.xyz * h; held += h; }
  }
  if (held > 0.) holdVel /= held;
  held = min(held, 1.);
  f += (home - p) * uSpring * (.6 + .8 * rnd) * (1. - held);

  if (uGrouping > 0.) { // grains of one patch move together and keep their shape
    vec3 gp = textureLod(uGPos, uv, uClump).xyz, gv = textureLod(uGVel, uv, uClump).xyz, gh = textureLod(uGHome, uv, uClump).xyz;
    f += (gp + (home - gh) - p) * uGrouping * 6.;
    v = mix(v, gv, 1. - exp(-uGrouping * 1.5 * uDt));
  }

  vec3 out3 = normalize(p + vec3(rnd - .5, fract(rnd * 7.3) - .5, fract(rnd * 3.7) - .5) * .2 + 1e-4);
  f += out3 * (uAudio.y * 8. + uBeat * 35.) * uMusic * (.5 + rnd);
  f += curl3(p * 2.5 + uTime * .3) * (uNoise + uAudio.z * 3.);
  f += curl3(p * 9. - uTime * .7) * uNoise * .6;              // fine octave: wispy filaments
  f += (vec3(hash(vec2(ij) + fract(uTime)), hash(vec2(ij) - fract(uTime)), hash(vec2(ij) * 1.7 + fract(uTime))) - .5) * uAudio.w * 40.;
  f += uWind;
  f.y -= uGravity * (.8 + .4 * rnd);

  v += f * uDt;
  v *= exp(-uDamping * uDt);
  v = mix(v, holdVel, 1. - exp(-held * 30. * uDt));
  if (uScatter > 0.) v += (vec3(hash(vec2(ij) * 1.3 + fract(uTime)), hash(vec2(ij) * .7 + 3.1), hash(vec2(ij) * 2.1 + 1.7)) - .5) * uScatter;
  if (uBlast > 0.) v += out3 * uBlast * (.5 + rnd);
  p += v * uDt;

  if (uWalls > .5) { // the invisible box around the scene
    vec3 b = uBox;
    if (uGravity > 0.) b.y = uBox.y - (uv.y * .14 + rnd * .01); // layered floor so sand piles up
    for (int a = 0; a < 3; a++) {
      if (abs(p[a]) > b[a]) { p[a] = sign(p[a]) * b[a]; v[a] *= -.35; v *= .9; }
    }
  }
  oPos = vec4(p, 1.);
  oVel = vec4(v, 0.);
}`;

const DRAW_VS = `#version 300 es
precision highp float;
uniform sampler2D uPos, uVel, uHome, uImage;
uniform int uGridW;
uniform mat4 uMVP;
uniform float uPointSize, uCamD, uTime, uGlitter;
uniform vec4 uAudio;
out vec3 vCol;
out float vSeed, vSpark;
float hash(float n){ return fract(sin(n) * 43758.5453); }
void main(){
  ivec2 ij = ivec2(gl_VertexID % uGridW, gl_VertexID / uGridW);
  vec4 P = texelFetch(uPos, ij, 0), c = texelFetch(uImage, ij, 0);
  float m = texelFetch(uHome, ij, 0).w;
  float sp = length(texelFetch(uVel, ij, 0).xyz);
  vSeed = fract(float(gl_VertexID) * .61803);
  vCol = c.rgb * (1. + min(sp, 3.) * .35 + uAudio.w * .4);
  // glitter: a few grains at a time catch the light and flash
  float flick = hash(vSeed * 91.7 + floor(uTime * 7. + vSeed * 13.));
  vSpark = step(1. - uGlitter * .035, flick) * (1. + min(sp, 2.));
  gl_Position = uMVP * vec4(P.xyz, 1.);
  if (m < .5 || c.a < .05) gl_Position = vec4(9., 9., 0., 1.);
  gl_PointSize = uPointSize * uCamD / max(gl_Position.w, .05);
}`;

// Grains are lit spheres once they're big enough to read as round; tiny ones are single dots.
const DRAW_FS = `#version 300 es
precision mediump float;
uniform float uSphere;
in vec3 vCol; in float vSeed, vSpark; out vec4 o;
void main(){
  vec3 spark = vec3(2.2, 2.3, 2.5) * vSpark;
  if (uSphere < .5) { o = vec4(vCol + spark, 1.); return; }
  vec2 c = gl_PointCoord * 2. - 1.;
  float r2 = dot(c, c);
  if (r2 > 1.) discard;
  vec3 n = vec3(c.x, -c.y, sqrt(1. - r2));
  vec3 L = normalize(vec3(-.45, .55, .7));
  float dif = max(dot(n, L), 0.);
  float spec = pow(max(reflect(-L, n).z, 0.), 24.);
  o = vec4(vCol * (.28 + .9 * dif) + spec * .35 + spark * spec * 2., 1.);
  gl_FragDepth = gl_FragCoord.z - n.z * .0002 - vSeed * .00001; // overlapping balls sort by their bulge
}`;

const COPY_FS = `#version 300 es
precision highp float;
uniform sampler2D uPos, uVel;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main(){ ivec2 ij = ivec2(gl_FragCoord.xy); o0 = texelFetch(uPos, ij, 0); o1 = texelFetch(uVel, ij, 0); }`;

function compile(gl, vs, fs) {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  const loc = {};
  const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(prog, i).name.replace('[0]', '');
    loc[name] = gl.getUniformLocation(prog, name);
  }
  return { prog, loc };
}

function tex(gl, internal, format, type, w, h, data, filter = gl.NEAREST) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
  for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, filter);
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
  return t;
}
function mipTex(gl, w, h, data = null) { // RGBA16F with a full mip chain, for patch averages
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA16F, w, h);
  if (data) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  if (data) gl.generateMipmap(gl.TEXTURE_2D);
  return t;
}
function fbo(gl, ...texs) {
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  texs.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
  gl.drawBuffers(texs.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return fb;
}

export function createSim(gl) {
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This GPU/browser cannot render to float textures (EXT_color_buffer_float).');
  const step = compile(gl, QUAD_VS, STEP_FS);
  const draw = compile(gl, DRAW_VS, DRAW_FS);
  const copy = compile(gl, QUAD_VS, COPY_FS);
  const vao = gl.createVertexArray(); // attribute-less drawing
  const fA = new Float32Array(MAX_FORCES * 4), fB = new Float32Array(MAX_FORCES * 4), fC = new Float32Array(MAX_FORCES * 4);
  let W = 0, H = 0, cur = 0, lod = 0, box = [1, 1, 1];
  let pos = [], vel = [], fbos = [], homeTex = null, imageTex = null, gPos = null, gVel = null, gHome = null, gFbo = null;
  const owned = () => [...pos, ...vel, homeTex, imageTex, gPos, gVel, gHome].filter(Boolean);

  // picture: a canvas already sized w x h. Grains start scattered (or bunched in the middle).
  function setImage(source, w, h, scatter = true) {
    owned().forEach(t => gl.deleteTexture(t));
    [...fbos, gFbo].filter(Boolean).forEach(f => gl.deleteFramebuffer(f));
    W = w; H = h; lod = Math.floor(Math.log2(Math.max(W, H)));
    const init = new Float32Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      init[i * 4] = (Math.random() * 2 - 1) * (scatter ? 1.8 : 0.05);
      init[i * 4 + 1] = (Math.random() * 2 - 1) * (scatter ? 1 : 0.05);
      init[i * 4 + 2] = (Math.random() * 2 - 1) * (scatter ? 0.6 : 0.05);
    }
    const zero = new Float32Array(W * H * 4);
    pos = [0, 1].map(() => tex(gl, gl.RGBA32F, gl.RGBA, gl.FLOAT, W, H, init));
    vel = [0, 1].map(() => tex(gl, gl.RGBA32F, gl.RGBA, gl.FLOAT, W, H, zero));
    fbos = [0, 1].map(i => fbo(gl, pos[i], vel[i]));
    homeTex = tex(gl, gl.RGBA32F, gl.RGBA, gl.FLOAT, W, H, zero);
    gPos = mipTex(gl, W, H); gVel = mipTex(gl, W, H); gHome = mipTex(gl, W, H, zero);
    gFbo = fbo(gl, gPos, gVel);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    imageTex = tex(gl, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, W, H, null);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    cur = 0;
  }

  // homes: Float32Array W*H*4 (xyz + mask) from shapes.js; boxHalf: containment half-extents
  function setHomes(homes, boxHalf) {
    gl.bindTexture(gl.TEXTURE_2D, homeTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.FLOAT, homes);
    gl.bindTexture(gl.TEXTURE_2D, gHome);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.FLOAT, homes);
    gl.generateMipmap(gl.TEXTURE_2D);
    box = boxHalf;
  }

  const bind = (unit, t, loc) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc, unit); };

  function stepOnce(state, dt) {
    const g = state.global, L = step.loc;
    const forces = state.forces.slice(0, MAX_FORCES);
    forces.forEach((f, i) => {
      fA.set([f.x, f.y, f.z ?? 0, f.radius ?? 0.15], i * 4);
      fB.set([KIND[f.kind] ?? 0, f.strength ?? 40, 0, 0], i * 4);
      fC.set([f.dx ?? 0, f.dy ?? 0, f.dz ?? 0, 0], i * 4);
    });
    gl.bindVertexArray(vao);
    gl.disable(gl.DEPTH_TEST);
    gl.viewport(0, 0, W, H);
    if (g.grouping > 0) { // refresh patch averages
      gl.useProgram(copy.prog);
      gl.bindFramebuffer(gl.FRAMEBUFFER, gFbo);
      bind(0, pos[cur], copy.loc.uPos); bind(1, vel[cur], copy.loc.uVel);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      for (const t of [gPos, gVel]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D); }
    }
    gl.useProgram(step.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[1 - cur]);
    bind(0, pos[cur], L.uPos); bind(1, vel[cur], L.uVel); bind(2, homeTex, L.uHome);
    bind(3, gPos, L.uGPos); bind(4, gVel, L.uGVel); bind(5, gHome, L.uGHome);
    const cam = state.camera;
    gl.uniform2f(L.uGrid, W, H);
    gl.uniform3f(L.uBox, box[0], box[1], box[2]);
    gl.uniform3f(L.uWind, g.wind.x, g.wind.y, g.wind.z ?? 0);
    gl.uniform3fv(L.uView, cam.forward);
    gl.uniform1f(L.uDt, dt);
    gl.uniform1f(L.uTime, state.time);
    gl.uniform1f(L.uSpring, g.spring);
    gl.uniform1f(L.uDamping, g.damping);
    gl.uniform1f(L.uGravity, g.gravity);
    gl.uniform1f(L.uNoise, g.noise);
    gl.uniform1f(L.uScatter, state.impulses.scatter);
    gl.uniform1f(L.uBlast, state.impulses.blast || 0);
    gl.uniform1f(L.uGrouping, g.grouping || 0);
    gl.uniform1f(L.uClump, Math.min(g.clump ?? 4, lod));
    gl.uniform1f(L.uBeat, state.audio.beat || 0);
    gl.uniform1f(L.uMusic, g.music ?? 1);
    gl.uniform1f(L.uWalls, g.walls === false ? 0 : 1);
    gl.uniform1i(L.uForceCount, forces.length);
    gl.uniform4fv(L.uFA, fA); gl.uniform4fv(L.uFB, fB); gl.uniform4fv(L.uFC, fC);
    const a = state.audio;
    gl.uniform4f(L.uAudio, a.level, a.bass, a.mid, a.high);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    cur = 1 - cur;
    state.impulses.scatter = 0;
    state.impulses.blast = 0;
  }

  // draws into whatever framebuffer is bound (post.begin sets it up)
  function render(state) {
    const L = draw.loc, v = state.view, g = state.global;
    gl.viewport(0, 0, v.width, v.height);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.useProgram(draw.prog);
    bind(0, pos[cur], L.uPos); bind(1, vel[cur], L.uVel); bind(2, homeTex, L.uHome); bind(3, imageTex, L.uImage);
    gl.uniform1i(L.uGridW, W);
    gl.uniformMatrix4fv(L.uMVP, false, state.camera.mvp);
    gl.uniform1f(L.uCamD, state.camera.distance);
    gl.uniform1f(L.uTime, state.time);
    gl.uniform1f(L.uGlitter, g.glitter ?? 0.5);
    const cellPx = (state.imgSize.h / 2) * v.height / H;
    const size = Math.max(1, cellPx * g.pointScale);
    gl.uniform1f(L.uPointSize, size);
    gl.uniform1f(L.uSphere, size >= 2.5 ? 1 : 0);
    const a = state.audio;
    gl.uniform4f(L.uAudio, a.level, a.bass, a.mid, a.high);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.POINTS, 0, W * H);
    gl.disable(gl.DEPTH_TEST);
  }

  return { setImage, setHomes, step: stepOnce, render, get grid() { return { w: W, h: H }; }, get box() { return box; } };
}
