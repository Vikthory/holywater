// GPU sand simulation. Each grain is one texel of a float texture (pos.xy, vel.zw).
// The grain at grid cell (i,j) "belongs" to image pixel (i,j); its home is computed in the shader.
// World space: y in [-1, 1], x in [-aspect, aspect].

const MAX_FORCES = 16;
const KIND = { push: 0, pull: 1, swirl: 2, blow: 3 };

const QUAD_VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

const STEP_FS = `#version 300 es
precision highp float;
uniform sampler2D uState;
uniform vec2 uGrid, uImgSize, uWind;
uniform float uDt, uTime, uSpring, uDamping, uGravity, uNoise, uAspect, uScatter;
uniform int uForceCount;
uniform vec4 uForceA[${MAX_FORCES}]; // x, y, radius, strength
uniform vec4 uForceB[${MAX_FORCES}]; // kind, dx, dy, -
uniform vec4 uAudio;                 // level, bass, mid, high
out vec4 o;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
vec2 curl(vec2 p){
  float e = .05;
  float a = vnoise(p + vec2(0, e)), b = vnoise(p - vec2(0, e));
  float c = vnoise(p + vec2(e, 0)), d = vnoise(p - vec2(e, 0));
  return vec2(a - b, -(c - d)) / (2. * e);
}

void main(){
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec2 uv = (vec2(ij) + .5) / uGrid;
  vec4 s = texelFetch(uState, ij, 0);
  vec2 p = s.xy, v = s.zw;
  vec2 home = (uv - .5) * uImgSize;
  float rnd = hash(vec2(ij) + .17);

  vec2 f = (home - p) * uSpring * (.6 + .8 * rnd);

  for (int i = 0; i < ${MAX_FORCES}; i++) {
    if (i >= uForceCount) break;
    vec4 A = uForceA[i], B = uForceB[i];
    vec2 d = p - A.xy;
    float r2 = dot(d, d);
    float fall = exp(-r2 / (A.z * A.z));
    vec2 n = d * inversesqrt(r2 + 1e-6);
    int kind = int(B.x + .5);
    if (kind == 0)      f += (n * A.w + B.yz * 10.) * fall;
    else if (kind == 1) f -= n * A.w * fall * smoothstep(0., A.z * .3, sqrt(r2));
    else if (kind == 2) f += (vec2(-n.y, n.x) * A.w - n * A.w * .15) * fall;
    else                f += B.yz * A.w * fall;
  }

  float lc = length(p) + 1e-4;
  f += p / lc * uAudio.y * 8. * (.5 + rnd);
  f += curl(p * 2.5 + uTime * .3) * (uNoise + uAudio.z * 3.);
  f += (vec2(hash(vec2(ij) + fract(uTime)), hash(vec2(ij) - fract(uTime))) - .5) * uAudio.w * 40.;
  f += uWind;
  f.y -= uGravity * (.8 + .4 * rnd);

  v += f * uDt;
  v *= exp(-uDamping * uDt);
  if (uScatter > 0.) v += (vec2(hash(vec2(ij) * 1.3 + fract(uTime)), hash(vec2(ij) * .7 + 3.1)) - .5) * uScatter;
  p += v * uDt;

  float floorY = -1. + (uGravity > 0. ? uv.y * .14 + rnd * .01 : 0.);
  if (p.y < floorY) { p.y = floorY; v.y *= -.25; v.x *= .6; }
  if (p.y > 1.) { p.y = 1.; v.y *= -.3; }
  if (abs(p.x) > uAspect) { p.x = sign(p.x) * uAspect; v.x *= -.3; }
  o = vec4(p, v);
}`;

const DRAW_VS = `#version 300 es
precision highp float;
uniform sampler2D uState, uImage;
uniform int uGridW;
uniform float uAspect, uPointSize;
uniform vec4 uAudio;
out vec4 vCol;
void main(){
  ivec2 ij = ivec2(gl_VertexID % uGridW, gl_VertexID / uGridW);
  vec4 s = texelFetch(uState, ij, 0);
  vec4 c = texelFetch(uImage, ij, 0);
  float sp = length(s.zw);
  vCol = vec4(c.rgb * (1. + min(sp, 3.) * .35 + uAudio.w * .4), 1.);
  gl_Position = c.a < .05 ? vec4(9., 9., 0., 1.) : vec4(s.x / uAspect, s.y, 0., 1.);
  gl_PointSize = uPointSize;
}`;

const DRAW_FS = `#version 300 es
precision mediump float;
in vec4 vCol; out vec4 o;
void main(){ o = vCol; }`;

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

function tex(gl, internal, format, type, w, h, data) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
  for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
  return t;
}

export function createSim(gl) {
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This GPU/browser cannot render to float textures (EXT_color_buffer_float).');
  const step = compile(gl, QUAD_VS, STEP_FS);
  const draw = compile(gl, DRAW_VS, DRAW_FS);
  const vao = gl.createVertexArray(); // attribute-less drawing
  const fA = new Float32Array(MAX_FORCES * 4), fB = new Float32Array(MAX_FORCES * 4);
  let W = 0, H = 0, states = [], fbos = [], imageTex = null, cur = 0;

  function setImage(source, w, h, scatter = true) {
    // source: a canvas already sized w x h holding the picture
    for (const t of states) gl.deleteTexture(t);
    for (const f of fbos) gl.deleteFramebuffer(f);
    if (imageTex) gl.deleteTexture(imageTex);
    W = w; H = h;
    const init = new Float32Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      init[i * 4] = (Math.random() * 2 - 1) * (scatter ? 1.8 : 0.05);
      init[i * 4 + 1] = (Math.random() * 2 - 1) * (scatter ? 1 : 0.05);
    }
    states = [0, 1].map(() => tex(gl, gl.RGBA32F, gl.RGBA, gl.FLOAT, W, H, init));
    fbos = states.map(t => {
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return fb;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    imageTex = tex(gl, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, W, H, null);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    cur = 0;
  }

  function stepOnce(state, dt) {
    const g = state.global, L = step.loc;
    const forces = state.forces.slice(0, MAX_FORCES);
    forces.forEach((f, i) => {
      fA.set([f.x, f.y, f.radius ?? 0.15, f.strength ?? 40], i * 4);
      fB.set([KIND[f.kind] ?? 0, f.dx ?? 0, f.dy ?? 0, 0], i * 4);
    });
    gl.useProgram(step.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[1 - cur]);
    gl.viewport(0, 0, W, H);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, states[cur]);
    gl.uniform1i(L.uState, 0);
    gl.uniform2f(L.uGrid, W, H);
    gl.uniform2f(L.uImgSize, state.imgSize.w, state.imgSize.h);
    gl.uniform2f(L.uWind, g.wind.x, g.wind.y);
    gl.uniform1f(L.uDt, dt);
    gl.uniform1f(L.uTime, state.time);
    gl.uniform1f(L.uSpring, g.spring);
    gl.uniform1f(L.uDamping, g.damping);
    gl.uniform1f(L.uGravity, g.gravity);
    gl.uniform1f(L.uNoise, g.noise);
    gl.uniform1f(L.uAspect, state.view.aspect);
    gl.uniform1f(L.uScatter, state.impulses.scatter);
    gl.uniform1i(L.uForceCount, forces.length);
    gl.uniform4fv(L.uForceA, fA);
    gl.uniform4fv(L.uForceB, fB);
    const a = state.audio;
    gl.uniform4f(L.uAudio, a.level, a.bass, a.mid, a.high);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    cur = 1 - cur;
    state.impulses.scatter = 0;
  }

  function render(state) {
    const L = draw.loc, v = state.view;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, v.width, v.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(draw.prog);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, states[cur]);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, imageTex);
    gl.uniform1i(L.uState, 0);
    gl.uniform1i(L.uImage, 1);
    gl.uniform1i(L.uGridW, W);
    gl.uniform1f(L.uAspect, v.aspect);
    const cellPx = (state.imgSize.h / 2) * v.height / H;
    gl.uniform1f(L.uPointSize, Math.max(1, cellPx * state.global.pointScale));
    const a = state.audio;
    gl.uniform4f(L.uAudio, a.level, a.bass, a.mid, a.high);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.POINTS, 0, W * H);
  }

  return { setImage, step: stepOnce, render, get grid() { return { w: W, h: H }; } };
}
