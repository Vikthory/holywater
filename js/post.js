// Film-look post-processing: HDR target, bloom, anamorphic streak, chromatic
// aberration, vignette, grain, ACES tonemap. Usage: post.begin(state) before
// drawing particles, post.end(state) after.

const VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
`;

// Fade (trails): colour is ignored, blending does dst * constant.
const FS_FADE = HEAD + `void main() { o = vec4(0.0); }`;

// Bright pass: 4-tap box downsample to half res, sRGB-ish -> linear, soft-knee threshold.
const FS_BRIGHT = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uThreshold, uKnee;
vec3 lin(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }
void main() {
  vec2 d = uTexel * 0.5;
  vec3 c = lin(texture(uTex, vUv + vec2(-d.x, -d.y)).rgb) + lin(texture(uTex, vUv + vec2(d.x, -d.y)).rgb)
         + lin(texture(uTex, vUv + vec2(-d.x, d.y)).rgb) + lin(texture(uTex, vUv + vec2(d.x, d.y)).rgb);
  c *= 0.25;
  c = min(c, vec3(40.0));
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  float w = max(soft, br - uThreshold) / max(br, 1e-4);
  o = vec4(c * w, 1.0);
}`;

// 13-tap downsample (Jimenez 2014).
const FS_DOWN = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel;
vec3 s(vec2 o) { return texture(uTex, vUv + o * uTexel).rgb; }
void main() {
  vec3 a = s(vec2(-2,-2)), b = s(vec2(0,-2)), c = s(vec2(2,-2));
  vec3 d = s(vec2(-1,-1)), e = s(vec2(1,-1));
  vec3 f = s(vec2(-2,0)), g = s(vec2(0,0)), h = s(vec2(2,0));
  vec3 i = s(vec2(-1,1)), j = s(vec2(1,1));
  vec3 k = s(vec2(-2,2)), l = s(vec2(0,2)), m = s(vec2(2,2));
  vec3 r = (d + e + i + j) * 0.125 + g * 0.125 + (a + c + k + m) * 0.03125 + (b + f + h + l) * 0.0625;
  o = vec4(r, 1.0);
}`;

// 9-tap tent upsample, added onto the bound target with blending.
const FS_UP = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uRadius;
vec3 s(vec2 o) { return texture(uTex, vUv + o * uTexel * uRadius).rgb; }
void main() {
  vec3 r = s(vec2(0)) * 4.0
    + (s(vec2(-1,0)) + s(vec2(1,0)) + s(vec2(0,-1)) + s(vec2(0,1))) * 2.0
    + s(vec2(-1,-1)) + s(vec2(1,-1)) + s(vec2(-1,1)) + s(vec2(1,1));
  o = vec4(r / 16.0, 1.0);
}`;

// Horizontal-only blur with exponential falloff; uStep in source texels.
const FS_STREAK = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uStep, uFall;
void main() {
  vec3 acc = texture(uTex, vUv).rgb; float wsum = 1.0;
  for (int k = 1; k <= 6; k++) {
    float w = pow(uFall, float(k));
    vec2 off = vec2(float(k) * uStep * uTexel.x, 0.0);
    acc += (texture(uTex, vUv + off).rgb + texture(uTex, vUv - off).rgb) * w;
    wsum += 2.0 * w;
  }
  o = vec4(acc / wsum, 1.0);
}`;

const FS_COMPOSITE = HEAD + `
uniform sampler2D uScene, uBloom, uStreak;
uniform vec2 uRes; uniform float uTime;
uniform float uBloomAmt, uStreakAmt, uAberr, uVignette, uGrain, uExposure;
uniform vec3 uTint;
vec3 lin(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }
vec3 aces(vec3 x) { return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float hash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
void main() {
  vec2 c = vUv - 0.5;
  float aspect = uRes.x / uRes.y;
  float r2 = dot(c * vec2(aspect, 1.0), c * vec2(aspect, 1.0));
  // Radial chromatic aberration, stronger toward the edges.
  vec2 off = c * r2 * uAberr * 0.035;
  vec3 col;
  col.r = lin(texture(uScene, vUv - off).rgb).r;
  col.g = lin(texture(uScene, vUv).rgb).g;
  col.b = lin(texture(uScene, vUv + off).rgb).b;
  vec3 bloom = texture(uBloom, vUv - off * 0.5).rgb;
  vec3 streak = texture(uStreak, vUv).rgb;
  col += bloom * uBloomAmt * 0.22;
  col += streak * uTint * uStreakAmt * 1.1;
  col = aces(col * uExposure);
  col = pow(col, vec3(1.0 / 2.2));
  // Contrast (gentle S-curve) and cool lifted shadows.
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.25);
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col += vec3(0.006, 0.014, 0.028) * pow(1.0 - luma, 3.0);
  // Vignette.
  float v = smoothstep(0.85, 0.15, length(c * vec2(mix(1.0, aspect, 0.5), 1.0)) * 1.15);
  col *= mix(1.0, v, uVignette);
  // Animated film grain, strongest in the mid-tones.
  float n = hash(vec3(gl_FragCoord.xy, floor(uTime * 24.0))) + hash(vec3(gl_FragCoord.yx + 17.0, floor(uTime * 24.0) + 3.0)) - 1.0;
  col += n * uGrain * 0.11 * (0.25 + luma * (1.0 - luma) * 3.0);
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const MIPS = 6;

export function createPost(gl) {
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('post shader: ' + gl.getShaderInfoLog(s));
    return s;
  };
  const vs = compile(gl.VERTEX_SHADER, VS);
  const program = fs => {
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('post link: ' + gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  };
  const P = {
    fade: program(FS_FADE), bright: program(FS_BRIGHT), down: program(FS_DOWN),
    up: program(FS_UP), streak: program(FS_STREAK), comp: program(FS_COMPOSITE),
  };
  const vao = gl.createVertexArray();

  const target = (w, h) => {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h };
  };
  const free = t => { if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } };

  let W = 0, H = 0, scene = null, depthRb = null, mips = [], sA = null, sB = null;
  function resize(w, h) {
    free(scene); mips.forEach(free); free(sA); free(sB);
    if (depthRb) gl.deleteRenderbuffer(depthRb);
    W = w; H = h;
    scene = target(w, h);
    depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) console.warn('post: HDR framebuffer incomplete');
    mips = [];
    for (let i = 0; i < MIPS; i++) mips.push(target(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
    const sw = Math.max(1, w >> 3), sh = Math.max(1, h >> 2);
    sA = target(sw, sh); sB = target(sw, sh);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  }

  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

  function pass(prog, dst, src) {
    gl.useProgram(prog.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
    gl.viewport(0, 0, dst ? dst.w : W, dst ? dst.h : H);
    if (src) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      if (prog.u.uTex) gl.uniform1i(prog.u.uTex, 0);
      if (prog.u.uTexel) gl.uniform2f(prog.u.uTexel, 1 / src.w, 1 / src.h);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function begin(state) {
    const g = state.global || {}, w = Math.max(1, state.view.width | 0), h = Math.max(1, state.view.height | 0);
    if (!g.film) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      return;
    }
    if (w !== W || h !== H || !scene) resize(w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fb);
    gl.viewport(0, 0, w, h);
    gl.depthMask(true);
    const trails = Math.min(0.95, Math.max(0, num(g.trails, 0)));
    if (trails > 0) {
      const depthOn = gl.isEnabled(gl.DEPTH_TEST);
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ZERO, gl.CONSTANT_COLOR);
      gl.blendColor(trails, trails, trails, 1);
      gl.bindVertexArray(vao);
      gl.useProgram(P.fade.p);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      if (depthOn) gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    } else {
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
  }

  function end(state) {
    const g = state.global || {};
    if (!g.film || !scene) return;
    const depthOn = gl.isEnabled(gl.DEPTH_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(vao);

    const bloom = num(g.bloom, 0.8), streak = num(g.streak, 0.6);

    // Bright pass -> mips[0] (half res).
    gl.useProgram(P.bright.p);
    gl.uniform1f(P.bright.u.uThreshold, 0.8);
    gl.uniform1f(P.bright.u.uKnee, 0.4);
    pass(P.bright, mips[0], scene);

    // Anamorphic streak from the (unblurred) bright pass, before the bloom upsample modifies mips[0].
    if (streak > 0) {
      gl.useProgram(P.streak.p);
      gl.uniform1f(P.streak.u.uFall, 0.7);
      gl.uniform1f(P.streak.u.uStep, 1.0);
      pass(P.streak, sA, mips[0]);      // gathers half-res texels into 1/8-width target
      let src = sA, dst = sB;
      for (const step of [1.5, 4, 10, 24]) {
        gl.uniform1f(P.streak.u.uFall, 0.82);
        gl.uniform1f(P.streak.u.uStep, step);
        pass(P.streak, dst, src);
        [src, dst] = [dst, src];
      }
      if (src !== sA) { [sA, sB] = [sB, sA]; } // keep the result in sA
    }

    // Bloom: downsample chain, then additive tent upsample back to mips[0].
    if (bloom > 0) {
      for (let i = 1; i < MIPS; i++) pass(P.down, mips[i], mips[i - 1]);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(P.up.p);
      gl.uniform1f(P.up.u.uRadius, 1.0);
      for (let i = MIPS - 2; i >= 0; i--) pass(P.up, mips[i], mips[i + 1]);
      gl.disable(gl.BLEND);
    }

    // Composite to the screen.
    const c = P.comp;
    gl.useProgram(c.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, scene.tex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, mips[0].tex);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, sA.tex);
    gl.uniform1i(c.u.uScene, 0); gl.uniform1i(c.u.uBloom, 1); gl.uniform1i(c.u.uStreak, 2);
    gl.uniform2f(c.u.uRes, W, H);
    gl.uniform1f(c.u.uTime, num(state.time, 0));
    gl.uniform1f(c.u.uBloomAmt, bloom);
    gl.uniform1f(c.u.uStreakAmt, streak);
    gl.uniform1f(c.u.uAberr, num(g.aberration, 0.5));
    gl.uniform1f(c.u.uVignette, num(g.vignette, 0.5));
    gl.uniform1f(c.u.uGrain, num(g.filmGrain, 0.25));
    gl.uniform1f(c.u.uExposure, num(g.exposure, 1.1));
    gl.uniform3f(c.u.uTint, 0.35, 0.65, 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null);
    if (depthOn) gl.enable(gl.DEPTH_TEST);
  }

  return { begin, end };
}
