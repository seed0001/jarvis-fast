// The water view's shaders (GLSL ES 3.0, through three.js RawShaderMaterial with glslVersion GLSL3).
// World frame: +y up, the view looks along +z, +x is to the left (right-handed, the same as three.js).
// Units: metres. Light: the same scale everywhere (the sun's light at the ground is about 22 x its colour; a lit
// surface gives albedo x light x 0.05), so meshes drawn by three.js and the shaders here sit in one picture.

export const FULLSCREEN_VS = /* glsl */`
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// ---------------------------------------------------------------- the sky's light (scattering), as a small map
export const SKY_LUT_FS = /* glsl */`
precision highp float;
out vec4 o;
uniform vec2 uSize;
uniform vec3 uSun, uMoon;
uniform float uSunI, uMoonI, uEnc, uTurbid, uGlow;
const float PI = 3.14159265;
const float RE = 6360e3, RA = 6420e3, HR = 7994.0, HM = 1200.0;
const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6);
const vec3 BO = vec3(2.04e-6, 4.97e-6, 1.95e-7);
vec2 sph(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd), c = dot(ro, ro) - r * r, d = b * b - c;
  if (d < 0.0) return vec2(1e9, -1e9);
  d = sqrt(d);
  return vec2(-b - d, -b + d);
}
vec3 scatter(vec3 rd, vec3 L, float I) {
  float BM = 21e-6 * uTurbid;
  vec3 ro = vec3(0.0, RE + 60.0, 0.0);
  float tmax = sph(ro, rd, RA).y;
  vec2 g = sph(ro, rd, RE);
  if (g.x > 0.0 && g.x < 1e8) tmax = min(tmax, g.x);
  float seg = tmax / 24.0, t = 0.0, odR = 0.0, odM = 0.0;
  vec3 sR = vec3(0.0), sM = vec3(0.0);
  float mu = dot(rd, L);
  float pR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float gg = 0.76;
  float pM = 3.0 / (8.0 * PI) * ((1.0 - gg * gg) * (1.0 + mu * mu)) / ((2.0 + gg * gg) * pow(1.0 + gg * gg - 2.0 * gg * mu, 1.5));
  for (int i = 0; i < 24; i++) {
    vec3 p = ro + rd * (t + seg * 0.5);
    float h = length(p) - RE;
    float hr = exp(-h / HR) * seg, hm = exp(-h / HM) * seg;
    odR += hr; odM += hm;
    vec2 lg = sph(p, L, RE);
    bool shadowed = lg.x > 0.0 && lg.x < 1e8; // the Earth's shadow: the blue band rising in the east at dusk
    if (!shadowed) {
      float sl = sph(p, L, RA).y / 8.0, lR = 0.0, lM = 0.0;
      for (int j = 0; j < 8; j++) {
        vec3 q = p + L * (sl * (float(j) + 0.5));
        float hh = length(q) - RE;
        lR += exp(-hh / HR) * sl; lM += exp(-hh / HM) * sl;
      }
      vec3 att = exp(-((BR + BO) * (odR + lR) + BM * 1.1 * (odM + lM)));
      sR += att * hr; sM += att * hm;
    }
    t += seg;
  }
  return I * (sR * BR * pR + sM * BM * pM);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float az = (uv.x - 0.5) * 2.0 * PI;
  float el = uv.y * uv.y * 0.5 * PI;
  vec3 d = vec3(sin(az) * cos(el), sin(el), cos(az) * cos(el));
  vec3 c = vec3(0.0011, 0.0016, 0.0032) * (0.6 + 0.4 * d.y) * uGlow; // the night sky's own faint light
  if (uSunI > 0.0) c += scatter(d, uSun, uSunI);
  if (uMoonI > 0.0) c += scatter(d, uMoon, uMoonI);
  o = vec4(c * uEnc, 1.0);
}`;

// ---------------------------------------------------------------- shared pieces
const NOISE = /* glsl */`
float h11(float x) { return fract(sin(x * 127.1) * 43758.5453); }
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float h31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float n11(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h11(i), h11(i + 1.0), f); }
float n21(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
}
const mat2 M2 = mat2(1.6, 1.2, -1.2, 1.6);
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * n21(p); p = M2 * p; a *= 0.5; } return s; }
float fbm4(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * n21(p); p = M2 * p; a *= 0.5; } return s; }
`;

// ---------------------------------------------------------------- the clouds: a real volume between two heights
// One pass draws them for the view (at half size), another for the whole sky dome (for the water's reflections).
const CLOUD_FN = /* glsl */`
uniform sampler3D uNoise;
uniform sampler2D uSky;
uniform float uTime, uDec, uCov, uKind, uBase, uTop, uStorm, uCirrus;
uniform vec3 uSun, uSunC, uMoon, uMoonC;
uniform vec2 uWind;
const float PI = 3.14159265;
${NOISE}
vec3 skyBase(vec3 d) {
  d.y = max(d.y, 0.0);
  float e = asin(min(d.y, 1.0));
  vec2 uv = vec2(atan(d.x, d.z) / (2.0 * PI) + 0.5, sqrt(e / (0.5 * PI)));
  return texture(uSky, uv).rgb * uDec;
}
float remap(float v, float a, float b, float c, float d) { return c + (v - a) / max(b - a, 1e-4) * (d - c); }
// where clouds are: a slow weather map (bigger gaps on fair days); a storm bank on the horizon when uStorm > 0
float weather(vec2 xz) {
  vec2 q = xz * 0.000045 + uWind * uTime * 0.00002;
  float w = fbm4(q) * 1.15 + 0.12 * n21(q * 6.0);
  float storm = uStorm * smoothstep(9000.0, 26000.0, length(xz)) * smoothstep(0.3, 0.8, n21(xz * 0.00003 + 7.0));
  return clamp(remap(w, 1.0 - uCov, 1.0, 0.0, 1.0) + storm, 0.0, 1.0);
}
float density(vec3 p, bool fine) {
  float top = uTop + 4500.0 * uStorm * smoothstep(9000.0, 26000.0, length(p.xz));
  float h = (p.y - uBase) / (top - uBase);
  if (h < 0.0 || h > 1.0) return 0.0;
  float cov = weather(p.xz);
  if (cov < 0.01) return 0.0;
  // shape over height: cumulus rounded at the top and flat at the base; stratus a thin even sheet
  float cu = smoothstep(0.0, 0.08, h) * smoothstep(1.0, 0.45, h);
  float st = smoothstep(0.0, 0.15, h) * smoothstep(0.45, 0.2, h);
  float shape = mix(st, cu, uKind);
  vec3 q = p * 0.00011 + vec3(uWind.x, 0.0, uWind.y) * uTime * 0.0011;
  vec4 n = texture(uNoise, q);
  float fbmW = n.g * 0.625 + n.b * 0.25 + n.a * 0.125;
  float base = remap(n.r, fbmW - 1.0, 1.0, 0.0, 1.0);
  base = remap(base * shape, 1.0 - cov, 1.0, 0.0, 1.0) * cov;
  if (base <= 0.0) return 0.0;
  if (fine) {
    vec4 d = texture(uNoise, q * 5.3 + vec3(0.0, uTime * 0.0006, 0.0));
    float det = mix(d.g * 0.625 + d.b * 0.25 + d.a * 0.125, 1.0 - (d.g * 0.625 + d.b * 0.25 + d.a * 0.125), clamp(h * 4.0, 0.0, 1.0));
    base = remap(base, det * 0.32, 1.0, 0.0, 1.0);
  }
  return max(base, 0.0) * 0.032;
}
float hg(float c, float g) { return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
// returns light scattered toward the eye (rgb) and how much of what is behind still shows (a)
vec4 marchClouds(vec3 ro, vec3 rd, int steps, int lsteps, float jit) {
  if (rd.y < 0.0005) return vec4(0.0, 0.0, 0.0, 1.0);
  float top = uTop + 4500.0 * uStorm;
  float t0 = (uBase - ro.y) / rd.y, t1 = min((top - ro.y) / rd.y, 60000.0);
  if (t1 <= t0) return vec4(0.0, 0.0, 0.0, 1.0);
  float dt = (t1 - t0) / float(steps), t = t0 + dt * jit;
  float T = 1.0;
  vec3 S = vec3(0.0);
  bool sunUp = uSun.y > -0.06;
  vec3 L = sunUp ? uSun : uMoon;
  vec3 LC = sunUp ? uSunC : uMoonC;
  float mu = dot(rd, L);
  float phase = mix(hg(mu, 0.75), hg(mu, -0.25), 0.3) * 4.0 * PI * 0.15 + 0.85 * 0.25;
  vec3 amb = skyBase(vec3(0.0, 1.0, 0.0)) * 1.5 + skyBase(normalize(vec3(rd.x, 0.1, rd.z))) * 0.5;
  for (int i = 0; i < 96; i++) {
    if (i >= steps || T < 0.02) break;
    vec3 p = ro + rd * t;
    float d = density(p, true);
    if (d > 0.0) {
      float ld = 0.0, ls = 90.0;
      for (int j = 0; j < 6; j++) { if (j >= lsteps) break; ld += density(p + L * ls * (float(j) + 0.5), false) * ls; ls *= 1.7; }
      float beer = exp(-ld * 1.0), powder = 1.0 - exp(-ld * 2.0 - 0.05);
      float hh = clamp((p.y - uBase) / (top - uBase), 0.0, 1.0);
      vec3 lit = LC * 0.05 * (beer * mix(1.0, powder * 2.0, 0.5) * phase) * 1.1 + amb * (0.35 + 0.65 * hh);
      float a = 1.0 - exp(-d * dt);
      S += T * lit * a;
      T *= 1.0 - a;
    }
    t += dt;
  }
  // fade the clouds into the haze far out
  float far = 1.0 - exp(-t0 * 0.000035);
  vec3 haze = skyBase(normalize(vec3(rd.x, max(rd.y, 0.02), rd.z)));
  S = mix(S, haze * (1.0 - T), far);
  // the high thin cirrus, a painted layer far above
  if (uCirrus > 0.0) {
    vec2 cq = rd.xz * (9000.0 / rd.y) * 0.00005 + vec2(uTime * 0.0018, 0.0);
    float ci = smoothstep(0.52, 0.95, fbm4(cq * vec2(1.0, 3.5))) * 0.45 * uCirrus * smoothstep(0.003, 0.1, rd.y);
    vec3 ccol = LC * 0.05 * (0.6 + 0.4 * phase) + amb * 0.9;
    S = S + T * ccol * ci; T *= 1.0 - ci;
  }
  return vec4(S, T);
}
`;

export const CLOUD_VIEW_FS = /* glsl */`
precision highp float;
precision highp sampler3D;
out vec4 o;
uniform vec2 uRes;
uniform vec3 uCamPos, uCamF, uCamR, uCamU;
uniform float uFocal;
uniform int uSteps;
${CLOUD_FN}
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 rd = normalize(uv.x * uCamR + uv.y * uCamU + uFocal * uCamF);
  float jit = h21(gl_FragCoord.xy + fract(uTime * 7.31) * 57.0);
  o = marchClouds(uCamPos, rd, uSteps, 5, jit);
}`;

// the dome: the upper half of the sky, the same mapping as the light map (x: all round, y: elevation squared)
export const CLOUD_DOME_FS = /* glsl */`
precision highp float;
precision highp sampler3D;
out vec4 o;
uniform vec2 uSize;
uniform vec3 uCamPos;
${CLOUD_FN}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float az = (uv.x - 0.5) * 2.0 * PI;
  float el = uv.y * uv.y * 0.5 * PI;
  vec3 d = vec3(sin(az) * cos(el), sin(el), cos(az) * cos(el));
  o = marchClouds(uCamPos, d, 32, 3, 0.5);
}`;

// ---------------------------------------------------------------- the stars, as points
// Each star at its real place, brightness from its magnitude, colour from its temperature. Dimmed and reddened
// through more air near the horizon, and twinkling there far more than overhead.
export const STAR_VS = /* glsl */`
in vec3 aEq;
in float aMag;
in vec3 aCol;
in float aSeed;
uniform mat4 projectionMatrix, viewMatrix;
uniform mat3 uEq;
uniform vec3 uCamPos;
uniform float uTime, uLim, uPx, uGain, uTwinkle, uCube;
out vec3 vCol;
out float vSize, vBright;
void main() {
  vec3 w = uEq * aEq;
  float sinEl = w.y;
  if (sinEl < -0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  // air: airmass, extinction (V about 0.22 mag per airmass), reddening
  float X = 1.0 / (max(sinEl, 0.0) + 0.025 * exp(-11.0 * max(sinEl, 0.0)));
  X = min(X, 40.0);
  float mag = aMag + 0.22 * X;
  vec3 ext = exp(-vec3(0.10, 0.17, 0.32) * X);
  // twinkling: fast, deep and colourful low down; a slow shimmer overhead
  float s = aSeed * 97.0;
  float tw = sin(uTime * (9.0 + aSeed * 13.0) + s) * 0.5 + sin(uTime * (17.0 + aSeed * 7.0) + s * 2.3) * 0.3 + sin(uTime * (3.1 + aSeed * 2.0) + s * 0.7) * 0.2;
  float depth = uTwinkle * clamp(0.06 + 0.035 * X, 0.0, 0.85);
  float flux = pow(10.0, -0.4 * (mag - 0.0)) * (1.0 + tw * depth);
  // fade out at the limiting magnitude (the sky's darkness of this place)
  float vis = smoothstep(uLim + 0.4, uLim - 0.6, mag);
  vBright = flux * vis * uGain;
  vec3 tint = aCol * ext;
  float hue = sin(uTime * 11.0 + s * 3.0) * depth * 0.5;
  vCol = tint * (1.0 + vec3(hue, -hue * 0.3, -hue)) / max(dot(tint, vec3(0.2126, 0.7152, 0.0722)), 1e-3) * dot(aCol, vec3(0.2126, 0.7152, 0.0722));
  // size: faint stars are one blurred pixel; bright ones a little larger with a glow
  vSize = clamp(2.6 + 1.5 * log2(max(vBright, 1e-6) / 0.004), 2.6, 30.0) * uPx;
  gl_PointSize = vSize;
  gl_Position = projectionMatrix * viewMatrix * vec4(uCamPos + w * 9000.0, 1.0);
  if (vBright < 0.00003) gl_PointSize = 0.0;
}`;
export const STAR_FS = /* glsl */`
precision highp float;
in vec3 vCol;
in float vSize, vBright;
out vec4 o;
uniform float uPx;
void main() {
  vec2 q = (gl_PointCoord - 0.5) * vSize; // in pixels
  float r2 = dot(q, q) / (uPx * uPx);
  // the star: a small blur (the eye's and the air's) holding all its light...
  float core = exp(-r2 * 1.1) * 0.36;
  // ...a soft glow and faint spikes for the bright ones
  float big = smoothstep(0.03, 1.5, vBright);
  float glow = big * exp(-sqrt(r2) * 0.55) * 0.02;
  vec2 a = abs(q) / uPx;
  float spike = big * 0.012 * (exp(-a.x * 2.2) * exp(-a.y * 0.16) + exp(-a.y * 2.2) * exp(-a.x * 0.16)) * smoothstep(1.0, 4.0, vBright);
  float e = min(vBright, 2.5) * (core + glow + spike);
  float cap = vBright > 2.5 ? (vBright - 2.5) * (glow + spike) * 0.6 : 0.0;
  o = vec4(vCol * (e + cap), 1.0);
}`;

// ---------------------------------------------------------------- everything you see, put together
export const COMPOSITE_FS = /* glsl */`
precision highp float;
precision highp sampler2D;
out vec4 o;
uniform vec2 uRes;
uniform float uTime, uDec, uExpo, uNight, uFocal, uNear, uFar;
uniform sampler2D uSky, uCloudV, uCloudDome, uMesh, uMeshDepth, uRefl, uStars, uMilky, uMoonTex;
uniform samplerCube uStarCube;
uniform vec3 uSun, uSunC, uMoon, uMoonC, uCelPole, uEclPole;
uniform mat3 uWorldToEq;
uniform float uMilkyK, uAirglow, uDark, uMoonR, uAurora;
uniform vec3 uCamPos, uCamF, uCamR, uCamU;
uniform vec3 uSunScreen;
// the water of this scene
uniform float uSea, uWaveA, uWaveF, uWaveN, uClarity, uFoam, uShore, uWeed, uCaustic, uSeaFar, uChop;
uniform vec3 uDeep, uScat, uWeedCol;
uniform vec2 uWaveDir;
uniform vec4 uIce;    // a frozen lake: ice inside an ellipse (centre x, z; half-widths x, z); open water outside it
uniform float uIceOn;
// the air of this scene
uniform vec4 uFog;   // density, height scale, mist amount, mist top (above the water)
uniform vec3 uMistCol;
uniform float uHaze;
// the terrace (scene 1): a fluted marble column on stone, with real material scans
uniform int uTerrace;
uniform sampler2D uMarbleC, uMarbleN, uMarbleR, uFloorC, uFloorN, uFloorR;
uniform int uHills;
// the assistant's rings, and the small rings of animals
uniform vec4 uRing[32];
uniform vec4 uRingC[32];
uniform int uRings;
uniform vec3 uTint;
uniform float uTintK;

const float PI = 3.14159265;
const vec3 COL = vec3(2.35, 0.0, 4.3);
const float EDGE = 7.15;
${NOISE}

// ---------- sky ----------
vec3 skyBase(vec3 d) {
  d.y = max(d.y, 0.0);
  float e = asin(min(d.y, 1.0));
  vec2 uv = vec2(atan(d.x, d.z) / (2.0 * PI) + 0.5, sqrt(e / (0.5 * PI)));
  return texture(uSky, uv).rgb * uDec;
}
vec4 cloudDome(vec3 d) {
  if (d.y <= 0.0) return vec4(0.0, 0.0, 0.0, 1.0);
  float e = asin(min(d.y, 1.0));
  return texture(uCloudDome, vec2(atan(d.x, d.z) / (2.0 * PI) + 0.5, sqrt(e / (0.5 * PI))));
}
// the Milky Way, from NASA's map, turned to where it is in this sky now
vec3 milky(vec3 d) {
  vec3 q = uWorldToEq * d;
  float ra = atan(q.y, q.x), dec = asin(clamp(q.z, -1.0, 1.0));
  vec2 uv = vec2(fract(0.5 - ra / (2.0 * PI)), 0.5 + dec / PI);
  vec3 c = texture(uMilky, uv, 1.6).rgb; // a little soft: the photo's own faint stars would read as grain; the real stars are drawn
  return pow(c, vec3(2.4)) * uMilkyK;
}
// the faint lights of a dark night: the green airglow low down, the zodiacal light along the ecliptic after dusk
// The aurora, toward the magnetic north: curtains hanging from a folding base line, fine vertical rays, green below and
// red above, rippling and brightening in surges (uAurora: strength of this place, 0 for none).
vec3 aurora(vec3 d) {
  if (uAurora <= 0.0 || d.y < 0.0) return vec3(0.0);
  vec2 nh = normalize(uCelPole.xz + vec2(1e-4));
  float az = atan(d.x * nh.y - d.z * nh.x, dot(d.xz, nh)); // 0 toward north
  float el = asin(clamp(d.y, 0.0, 1.0));
  float t = uTime * 0.03;
  float base = 0.13 + 0.09 * (fbm4(vec2(az * 1.6 + t, t * 0.7)) - 0.5) * 2.0 + 0.05 * sin(az * 3.0 + t * 2.0);
  float fold = 0.5 + 0.5 * sin(az * 7.0 + 4.0 * fbm4(vec2(az * 2.0 - t * 1.3, 1.7)) + t * 3.0);
  float rays = 0.45 + 0.55 * fbm4(vec2(az * 90.0 + t * 8.0, t * 2.0));
  float h = el - base;
  float curtain = smoothstep(-0.015, 0.0, h) * exp(-max(h, 0.0) / 0.16) * rays * (0.35 + 0.65 * fold);
  float span = smoothstep(1.9, 0.6, abs(az));
  float surge = 0.55 + 0.45 * sin(uTime * 0.011) * sin(uTime * 0.0047 + 1.0);
  vec3 col = mix(vec3(0.12, 1.0, 0.35), vec3(0.9, 0.12, 0.3), smoothstep(0.08, 0.3, h));
  col += vec3(0.0, 0.0, 0.25) * smoothstep(0.0, -0.01, h); // the violet-blue lower edge
  return col * curtain * span * surge * uAurora * 0.004;
}
vec3 nightLights(vec3 d) {
  float el = max(d.y, 0.0);
  vec3 c = vec3(0.30, 1.0, 0.42) * uAirglow * exp(-el * 7.0) * smoothstep(0.0, 0.03, el);
  float b = asin(clamp(dot(d, uEclPole), -1.0, 1.0));
  vec3 sp = normalize(uSun - uEclPole * dot(uSun, uEclPole));
  vec3 dp = normalize(d - uEclPole * dot(d, uEclPole));
  float elong = acos(clamp(dot(sp, dp), -1.0, 1.0));
  float dep = smoothstep(-0.2, -0.32, uSun.y);
  c += vec3(1.0, 0.92, 0.8) * 0.0009 * uDark * exp(-abs(b) / 0.16) * exp(-elong / 0.55) * dep;
  c += aurora(d) * dep;
  return c * uNight;
}
// the night sky's points of light behind clouds; direct ones come drawn (uStars), reflected ones from the cube
vec3 nightSky(vec3 d, vec2 suv, bool direct) {
  if (uNight < 0.003 || d.y < -0.01) return vec3(0.0);
  float fade = smoothstep(-0.01, 0.06, d.y);
  vec3 st = direct ? texture(uStars, suv).rgb : texture(uStarCube, d).rgb;
  return (st + (milky(d) * uDark + nightLights(d)) * uNight) * fade;
}
// The sun: limb darkening, flattened and reddened as it sets, the green flash on a clean sea horizon
vec3 sunDisc(vec3 rd) {
  float sq = mix(0.82, 1.0, smoothstep(-0.005, 0.04, uSun.y)); // refraction squashes it near the horizon
  vec3 up = normalize(vec3(0.0, 1.0, 0.0) - uSun * uSun.y);
  vec3 dv = rd - uSun * dot(rd, uSun);
  vec2 q = vec2(length(dv - up * dot(dv, up)), dot(dv, up) / sq) / 0.0115;
  float r = length(q);
  if (r > 1.25) return vec3(0.0);
  float mu = sqrt(max(1.0 - r * r, 0.0));
  vec3 limb = vec3(1.0) - vec3(0.4, 0.5, 0.6) * (1.0 - mu);
  vec3 c = uSunC * 16.0 * limb * smoothstep(1.0, 0.97, r);
  // green flash: the last sliver at the top as it goes under
  float flash = smoothstep(0.006, -0.002, uSun.y) * smoothstep(-0.012, -0.004, uSun.y) * smoothstep(0.55, 0.9, q.y) * smoothstep(1.02, 0.94, r);
  c += vec3(0.05, 1.0, 0.35) * flash * 0.9;
  c += uSunC * 0.25 * exp(-r * 2.6); // the bright air right around it
  return c;
}
// The moon in its real phase, lit by where the sun really is, with NASA's map of its face and earthshine on the dark side
vec3 moonDisc(vec3 rd) {
  vec3 mu = normalize(uCelPole - uMoon * dot(uCelPole, uMoon));
  vec3 mr = cross(uMoon, mu);
  vec2 q = vec2(dot(rd, mr), dot(rd, mu)) / uMoonR;
  float r2 = dot(q, q);
  if (dot(rd, uMoon) < 0.0 || r2 > 1.6) return vec3(0.0);
  vec3 halo = uMoonC * 0.006 * exp(-sqrt(r2) * 1.2) * uHaze;
  if (r2 > 1.0) return halo;
  vec3 n = q.x * mr + q.y * mu - sqrt(1.0 - r2) * uMoon;
  float lon = atan(dot(n, mr), dot(n, -uMoon)), lat = asin(clamp(dot(n, mu), -1.0, 1.0));
  vec3 alb = texture(uMoonTex, vec2(0.5 + lon / (2.0 * PI), 0.5 + lat / PI)).rgb;
  float lit = max(dot(n, uSun), 0.0);
  float edge = smoothstep(1.0, 0.95, r2);
  vec3 sunlit = alb * lit * 0.6;
  vec3 earthshine = alb * 0.0035;
  vec3 airLight = uMoonC / max(dot(uMoonC, vec3(0.333)), 1e-5); // the air's colouring low on the horizon
  return ((sunlit + earthshine) * airLight * 0.36 * smoothstep(-0.02, 0.02, uMoon.y)) * edge + halo;
}

// ---------- the water ----------
float seaH(vec2 p, int n, out vec2 g) {
  float f = uWaveF, a = 0.34 * uWaveA, h = 0.0, ws = 0.0;
  g = vec2(0.0);
  vec2 q = p;
  float base = atan(uWaveDir.y, uWaveDir.x);
  for (int i = 0; i < 38; i++) {
    if (i >= n) break;
    float ang = base + 0.35 * uChop + 1.25 * uChop * sin(float(i) * 2.3999 + 0.6);
    vec2 dir = vec2(cos(ang), sin(ang));
    float x = dot(dir, q) * f - uTime * sqrt(9.81 * f);
    float e = exp(sin(x) - 1.0), cs = cos(x);
    h += a * e;
    g += a * e * cs * f * dir;
    ws += a;
    q += dir * (a * e * cs) * 0.42;
    f *= 1.19; a *= 0.79;
  }
  return h - ws * 0.466;
}
float rings(vec2 p, inout vec2 g, out vec3 glow) {
  float h = 0.0;
  glow = vec3(0.0);
  for (int i = 0; i < 32; i++) {
    if (i >= uRings) break;
    vec4 R = uRing[i];
    float age = uTime - R.z;
    if (age < 0.0) continue;
    vec2 dv = p - R.xy;
    float r = length(dv) + 1e-4;
    float sz = uRingC[i].a < 0.0 ? 0.22 : 1.0; // an animal's ring is small and quick
    float front = age * 3.0 * sz, w = (1.1 + age * 0.45) * sz, x = r - front;
    float pk = exp(-x * x / (w * w));
    if (pk < 0.002) continue;
    float amp = R.w * exp(-age * 0.36 / sz) / (1.0 + 0.045 * r / sz);
    float k = 2.6 / sz, s = sin(k * x), c = cos(k * x);
    h += amp * pk * s;
    g += amp * pk * (k * c - 2.0 * x / (w * w) * s) * dv / r;
    if (uRingC[i].a > 0.0) glow += uRingC[i].rgb * pk * (0.45 + 0.55 * c) * exp(-age * 0.42) * uRingC[i].a;
  }
  return h;
}
float seaAt(vec2 p) { vec2 g; vec3 gl; float h = seaH(p, 9, g); h += rings(p, g, gl); return uSea + h; }
float traceSea(vec3 ro, vec3 rd, float tlim) {
  float span = 1.35 * max(uWaveA, 0.05) + 0.3;
  float top = uSea + span, bot = uSea - span;
  if (ro.y < bot) return 1e9;
  float t0 = max((top - ro.y) / rd.y, 0.0), t1 = min((bot - ro.y) / rd.y, min(tlim, uSeaFar));
  if (t0 > tlim) return 1e9;
  float tp = t0;
  if (ro.y + rd.y * t0 - seaAt((ro + rd * t0).xz) < 0.0) return t0;
  for (int i = 1; i <= 60; i++) {
    float k = float(i) / 60.0, t = mix(t0, t1, k * k);
    if (ro.y + rd.y * t - seaAt((ro + rd * t).xz) < 0.0) {
      float a = tp, b = t;
      for (int j = 0; j < 7; j++) { float m = 0.5 * (a + b); if (ro.y + rd.y * m - seaAt((ro + rd * m).xz) < 0.0) b = m; else a = m; }
      return 0.5 * (a + b);
    }
    tp = t;
  }
  return t1 < uSeaFar - 1.0 && t1 < tlim ? t1 : (rd.y < 0.0 ? (uSea - ro.y) / rd.y : 1e9);
}
// sunlight focused through the waves onto a shallow bottom
float caustic(vec2 p) {
  vec2 q = p * 1.7;
  float c = 0.0;
  for (int i = 0; i < 3; i++) {
    vec2 w = vec2(n21(q + uTime * 0.35), n21(q.yx - uTime * 0.3)) * 2.0;
    c += pow(1.0 - abs(n21(q + w) * 2.0 - 1.0), 6.0);
    q = M2 * q * 0.9;
  }
  return c / 3.0;
}

// ---------- ice ----------
// how frozen a point is: 1 inside the ice sheet, 0 on the open water near the shore, with a ragged edge
float iceAt(vec2 p) {
  if (uIceOn < 0.5) return 0.0;
  float e = length((p - uIce.xy) / uIce.zw);
  // a ragged edge: bays and tongues of ice, broken floes along it, and a few open leads running into the sheet
  e += (fbm4(p * 0.007) - 0.5) * 0.7 + (fbm4(p * 0.03) - 0.5) * 0.22 + (n21(p * 0.2) - 0.5) * 0.05;
  float ice = smoothstep(1.0, 0.985, e);
  // broken plates: Voronoi cells a few metres across with dark water in the cracks between them, packed tight at the
  // edge of the sheet and thinning out into the open water
  vec2 g = p * 0.17, gi = floor(g), gf = fract(g);
  float d1 = 9.0, d2 = 9.0; vec2 id = gi;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    vec2 c = o + vec2(h21(gi + o), h21(gi + o + 5.3)) * 0.9 - gf;
    float d = dot(c, c);
    if (d < d1) { d2 = d1; d1 = d; id = gi + o; } else if (d < d2) d2 = d;
  }
  float plate = smoothstep(0.05, 0.1, sqrt(d2) - sqrt(d1));
  float keep = step(smoothstep(0.98, 1.14, e), h21(id + 9.1) * 0.999);
  ice = max(ice, plate * keep * step(e, 1.14));
  float lead = abs(fbm4(p * vec2(0.004, 0.011) + 3.0) - 0.5);
  ice *= smoothstep(0.004, 0.012, lead);
  return ice;
}
// the ice itself: black clear ice in places, white where it is snowed over, cracks, bubbles caught under it
vec3 shadeIce(vec3 p, vec3 rd, vec3 amb, float t) {
  vec2 q = p.xz;
  float snowy = smoothstep(0.35, 0.75, fbm4(q * 0.045) + 0.25 * n21(q * 0.6));
  // cracks: the edges of a Voronoi pattern at two sizes
  float crack = 0.0;
  for (int s = 0; s < 2; s++) {
    float sc = s == 0 ? 0.08 : 0.35;
    vec2 g = q * sc, i = floor(g), f = fract(g);
    float d1 = 9.0, d2 = 9.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 c = o + vec2(h21(i + o), h21(i + o + 7.7)) - f;
      float d = dot(c, c);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    crack = max(crack, smoothstep(0.035, 0.0, sqrt(d2) - sqrt(d1)) * (s == 0 ? 1.0 : 0.5));
  }
  crack *= exp(-t * 0.006);
  vec3 clear = vec3(0.012, 0.03, 0.04);           // black ice: you see the dark water through it
  vec3 white = vec3(0.78, 0.84, 0.9);             // snow on the ice
  vec3 alb = mix(mix(vec3(0.3, 0.42, 0.5), clear, smoothstep(0.55, 0.2, fbm4(q * 0.012))), white, snowy);
  // bubbles frozen in the clear ice: small pale discs
  vec2 bq = q * 3.0, bi = floor(bq), bf = fract(bq) - 0.5;
  float bub = step(0.93, h21(bi)) * smoothstep(0.18, 0.08, length(bf)) * (1.0 - snowy) * exp(-t * 0.03);
  alb = mix(alb, vec3(0.6, 0.7, 0.75), bub * 0.7);
  alb = mix(alb, alb * 0.35, crack * (1.0 - snowy * 0.6));
  vec3 N = normalize(vec3((n21(q * 1.3) - 0.5) * 0.03 * snowy, 1.0, (n21(q.yx * 1.3) - 0.5) * 0.03 * snowy));
  vec3 c = alb * (uSunC * max(dot(N, uSun), 0.0) * 0.05 + uMoonC * max(dot(N, uMoon), 0.0) * 0.05 + amb * 0.85);
  // a glossy sheen where it is bare, a mirror of the sky at low angles
  vec3 R = reflect(rd, N); R.y = abs(R.y);
  float F = 0.03 + 0.97 * pow(1.0 - max(dot(N, -rd), 0.0), 5.0);
  vec4 cl = cloudDome(R);
  c += (skyBase(R) * cl.a + cl.rgb) * F * (1.0 - snowy * 0.8) * 0.8;
  vec3 H = normalize(uSun - rd);
  c += uSunC * pow(max(dot(N, H), 0.0), 400.0) * 0.4 * (1.0 - snowy) * step(0.0, uSun.y);
  return c;
}

// ---------- the terrace and the column (scene 1) ----------
float sdColumn(vec3 p) {
  p -= COL;
  vec3 b = abs(p - vec3(0.0, 0.14, 0.0)) - vec3(0.66, 0.14, 0.66);
  float plinth = length(max(b, 0.0)) + min(max(b.x, max(b.y, b.z)), 0.0) - 0.015;
  float rr = length(p.xz);
  float tor = length(vec2(rr - 0.5, p.y - 0.37)) - 0.09;
  float tor2 = length(vec2(rr - 0.46, p.y - 0.5)) - 0.05;
  float ang = atan(p.z, p.x);
  float fl = 0.5 + 0.5 * cos(ang * 20.0);
  float r = 0.45 - 0.0075 * p.y;
  // chips on the flute edges, worn where hands reach
  float chip = (n21(vec2(ang * 30.0, p.y * 9.0)) - 0.5) * 0.006 * smoothstep(0.7, 1.0, fl);
  float shaft = max(rr - (r - 0.03 * pow(fl, 0.6) * smoothstep(0.55, 0.75, p.y) * mix(1.0, 0.55, smoothstep(0.9, 1.6, p.y) * smoothstep(2.1, 1.6, p.y)) + chip), 0.52 - p.y);
  return min(plinth, min(min(tor, tor2), shaft)) * 0.8;
}
vec2 cylHit(vec3 ro, vec3 rd) {
  vec2 oc = ro.xz - COL.xz, d = rd.xz;
  float a = dot(d, d), b = dot(oc, d), c = dot(oc, oc) - 0.96 * 0.96, D = b * b - a * c;
  if (D < 0.0 || a < 1e-8) return vec2(-1.0);
  D = sqrt(D);
  return vec2((-b - D) / a, (-b + D) / a);
}
float marchColumn(vec3 ro, vec3 rd) {
  vec2 h = cylHit(ro, rd);
  if (h.y < 0.0) return -1.0;
  float t = max(h.x, 0.0);
  for (int i = 0; i < 110; i++) {
    vec3 p = ro + rd * t;
    float d = sdColumn(p);
    if (d < 0.0005 * t) return p.y < 0.0 ? -1.0 : t;
    t += d;
    if (t > h.y) break;
  }
  return -1.0;
}
vec3 colNormal(vec3 p) {
  vec2 e = vec2(0.0012, 0.0);
  return normalize(vec3(sdColumn(p + e.xyy) - sdColumn(p - e.xyy), sdColumn(p + e.yxy) - sdColumn(p - e.yxy), sdColumn(p + e.yyx) - sdColumn(p - e.yyx)));
}
float colShadow(vec3 p, vec3 L) {
  if (L.y <= 0.0) return 1.0;
  vec2 h = cylHit(p, L);
  if (h.y < 0.0) return 1.0;
  float t = max(h.x, 0.01), s = 1.0;
  for (int i = 0; i < 48; i++) {
    vec3 q = p + L * t;
    if (q.y > 16.0) break;
    float d = sdColumn(q);
    s = min(s, 12.0 * d / t);
    if (s < 0.005) return 0.0;
    t += max(d, 0.02);
    if (t > h.y) break;
  }
  return clamp(s, 0.0, 1.0);
}
// tangent-space normal map on a surface with normal N and texture directions T (u) and B (v)
vec3 bump(sampler2D nm, vec2 uv, vec3 N, vec3 T, vec3 B, float k) {
  vec3 t = texture(nm, uv).xyz * 2.0 - 1.0;
  t.xy *= k;
  return normalize(T * t.x + B * t.y + N * t.z);
}
vec3 litSolid(vec3 p, vec3 N, vec3 alb, float rough, vec3 rd, float ao, vec3 amb) {
  float sh = colShadow(p + N * 0.012, uSun);
  vec3 sunS = mix(uSunC, vec3(dot(uSunC, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.0, 0.9, 0.72), 0.85);
  vec3 c = alb * (sunS * max(dot(N, uSun), 0.0) * sh * 0.05
               + uMoonC * max(dot(N, uMoon), 0.0) * 0.05
               + mix(amb, vec3(dot(amb, vec3(0.333))), 0.45) * (0.55 + 0.45 * N.y) * ao * 0.8);
  // a sheen where the polish is left: the sun's glint and a blurred sky
  vec3 H = normalize(uSun - rd);
  float a2 = max(rough * rough, 0.02);
  float D = a2 / (PI * pow(max(dot(N, H), 0.0) * max(dot(N, H), 0.0) * (a2 - 1.0) + 1.0, 2.0));
  float F = 0.04 + 0.96 * pow(1.0 - max(dot(N, -rd), 0.0), 5.0);
  c += sunS * D * 0.04 * 0.05 * max(dot(N, uSun), 0.0) * sh * (1.0 - rough);
  vec3 rr = normalize(mix(reflect(rd, N), N, rough) + vec3(0.0, 0.25, 0.0));
  return c + min(F, 0.3) * 0.12 * (1.0 - rough * 0.7) * skyBase(rr);
}
vec3 shadeColumn(vec3 p, vec3 rd, vec3 amb) {
  vec3 N = colNormal(p);
  float ang = atan(p.z - COL.z, p.x - COL.x);
  vec2 uv = vec2(ang * 0.45 / PI * 1.4, p.y * 0.42);
  vec3 T = normalize(vec3(-sin(ang), 0.0, cos(ang))), B = vec3(0.0, 1.0, 0.0);
  vec3 Nd = bump(uMarbleN, uv, N, T, B, 0.6);
  vec3 alb = texture(uMarbleC, uv).rgb * 1.05;
  vec3 arm = texture(uMarbleR, uv).rgb;
  float worn = smoothstep(0.9, 1.4, p.y) * smoothstep(1.9, 1.4, p.y); // polish rubbed off at hand height
  float rough = clamp(arm.g * 0.8 + worn * 0.25, 0.15, 1.0);
  alb *= mix(0.62, 1.0, smoothstep(0.0, 1.1, p.y)); // weathered near the ground
  alb *= mix(vec3(0.86, 0.87, 0.82), vec3(1.0), smoothstep(0.0, 0.5, p.y)); // a little green-grey lichen at the foot
  float ao = clamp(sdColumn(p + N * 0.06) / 0.06, 0.25, 1.0) * mix(0.55, 1.0, smoothstep(0.0, 0.5, p.y)) * arm.r;
  return litSolid(p, Nd, alb, rough, rd, ao, amb);
}
vec3 shadeFloor(vec3 p, vec3 rd, vec3 amb) {
  float edge = smoothstep(EDGE - 0.22, EDGE, p.z);
  vec3 N = normalize(vec3(0.0, 1.0, edge * 0.9));
  vec2 uv = p.xz * 0.36;
  vec3 Nd = bump(uFloorN, uv, N, vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 1.0), 1.0);
  vec3 alb = texture(uFloorC, uv).rgb;
  vec3 arm = texture(uFloorR, uv).rgb;
  // big slow variation so the tiles never look repeated, and salt crust near the sea edge
  alb *= 0.86 + 0.28 * fbm4(p.xz * 0.35);
  alb = mix(alb, vec3(0.78, 0.77, 0.73), smoothstep(EDGE - 1.6, EDGE, p.z) * 0.25 * smoothstep(0.45, 0.75, n21(p.xz * 2.2)));
  float ao = mix(0.5, 1.0, smoothstep(0.0, 1.1, length(p.xz - COL.xz) - 0.6)) * arm.r;
  vec3 c = litSolid(p, Nd, alb, clamp(arm.g, 0.3, 1.0), rd, ao, amb);
  return c * (1.0 - edge * 0.25);
}
float hill(vec3 d) {
  float az = atan(-d.x, d.z);
  float m1 = smoothstep(-1.3, -1.02, az) * smoothstep(-0.2, -0.46, az);
  float m2 = smoothstep(0.36, 0.45, az) * smoothstep(0.68, 0.55, az);
  float n = n11(az * 7.0) * 0.55 + n11(az * 19.0) * 0.27 + n11(az * 53.0) * 0.12 + n11(az * 150.0) * 0.06;
  return m1 * (0.004 + 0.034 * n) + m2 * (0.002 + 0.016 * n);
}
vec3 hillCol(vec3 amb, vec3 haze) {
  vec3 c = amb * 0.32 + uSunC * 0.0035 * max(uSun.y, 0.0) + uMoonC * 0.004;
  return mix(c, haze, 0.55);
}

vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float viewT(float depth, vec3 rd) {
  float z = depth * 2.0 - 1.0;
  float vz = 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
  return vz / max(dot(rd, uCamF), 1e-4);
}
// the air between you and a thing at distance t: haze, and mist lying on the water
vec3 air(vec3 col, vec3 p, float t, vec3 rd, vec3 haze) {
  // the haze thins with height: the air's density averaged along the line of sight (exponential with height), so a
  // high summit far off stands out clearer than the plain in front of it
  float H = max(uFog.y, 1.0);
  float y0 = max(uCamPos.y - uSea, 0.0), y1 = max(p.y - uSea, 0.0), dy = y1 - y0;
  float avg = abs(dy) > 0.5 ? H / dy * (exp(-y0 / H) - exp(-y1 / H)) : exp(-y1 / H);
  float k = 1.0 - exp(-t * uFog.x * avg);
  col = mix(col, haze, k);
  if (uFog.z > 0.0) {
    float m = uFog.z * exp(-max(p.y - uSea, 0.0) / uFog.w) * (1.0 - exp(-t * 0.004)) * (0.7 + 0.3 * fbm4(p.xz * 0.01 + vec2(uTime * 0.01, 0.0)));
    col = mix(col, uMistCol, clamp(m, 0.0, 0.95));
  }
  return col;
}

void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 suv = fc / uRes;
  vec2 uv = (fc - 0.5 * uRes) / uRes.y;
  vec3 rd = normalize(uv.x * uCamR + uv.y * uCamU + uFocal * uCamF);
  vec3 ro = uCamPos;

  vec3 amb = skyBase(vec3(0.0, 1.0, 0.0)) * 0.8 + skyBase(normalize(vec3(rd.x, 0.2, rd.z))) * 0.35;
  vec3 haze = skyBase(normalize(vec3(rd.x, 0.012, rd.z))) * mix(1.0, 1.25, uHaze);
  vec3 col;

  vec4 mesh = texture(uMesh, suv);
  float md = texture(uMeshDepth, suv).r;
  bool veilOnly = md > 0.9999999; // only see-through things here (spray, dust, a whale's blow): laid over what is behind
  float tm = mesh.a > 0.0 && !veilOnly ? viewT(md, rd) : 1e9;

  float tc = -1.0, tf = -1.0;
  if (uTerrace == 1) {
    tc = marchColumn(ro, rd);
    if (rd.y < 0.0) { tf = -ro.y / rd.y; vec3 fp = ro + rd * tf; if (fp.z > EDGE || abs(fp.x) > 30.0) tf = -1.0; }
  }
  float tSolid = tc > 0.0 && (tf < 0.0 || tc < tf) ? tc : tf;
  bool solid = tSolid > 0.0 && tSolid < tm;

  float tw = 1e9;
  if (!solid && rd.y < 0.0) tw = traceSea(ro, rd, min(tm, 1e8) + 2.0);

  if (solid) {
    vec3 p = ro + rd * tSolid;
    col = tSolid == tc ? shadeColumn(p, rd, amb) : shadeFloor(p, rd, amb);
  } else if (tm < tw) {
    // a thing in the world (terrain, a tree, an animal): drawn by three.js, given the same air here
    vec3 p = ro + rd * tm;
    col = air(mesh.rgb, p, tm, rd, haze);
  } else if (tw < 1e8) {
    float t = tw;
    vec3 p = ro + rd * t;
    int n = int(mix(uWaveN, 9.0, smoothstep(6.0, 1400.0, t)));
    vec2 g; vec3 glow;
    float h = seaH(p.xz, n, g);
    h += rings(p.xz, g, glow);
    g /= 1.0 + t * 0.0012;
    vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
    vec3 V = -rd;
    float NdV = max(dot(N, V), 0.0);
    float F = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
    vec3 R = reflect(rd, N);
    R.y = abs(R.y);
    // what the water mirrors: sky, clouds, stars, the land and animals above it
    vec4 cl = cloudDome(R);
    vec3 refl = skyBase(R) * cl.a + cl.rgb + nightSky(R, suv, false) * cl.a * 0.85;
    if (uHills == 1 && R.y < hill(R)) refl = hillCol(amb, haze);
    vec2 duv = suv + N.xz * vec2(0.6, 0.35) * 0.06 / (1.0 + t * 0.02);
    vec4 rm = texture(uRefl, vec2(duv.x, duv.y));
    refl = mix(refl, rm.rgb, rm.a);
    // the sun and moon on the water: the glitter path
    float rough = clamp(0.03 + t * 0.00011, 0.03, 0.22), a2 = rough * rough;
    vec3 Hs = normalize(uSun + V);
    float Ds = a2 / (PI * pow(max(dot(N, Hs), 0.0) * max(dot(N, Hs), 0.0) * (a2 - 1.0) + 1.0, 2.0));
    float Fs = 0.02 + 0.98 * pow(1.0 - max(dot(Hs, V), 0.0), 5.0);
    vec3 spec = uSunC * Ds * Fs * 0.12 * step(0.0, uSun.y) * (1.0 - rm.a);
    vec3 Hm = normalize(uMoon + V);
    float Dm = a2 / (PI * pow(max(dot(N, Hm), 0.0) * max(dot(N, Hm), 0.0) * (a2 - 1.0) + 1.0, 2.0));
    spec += uMoonC * Dm * 0.02 * 0.5 * step(0.0, uMoon.y) * (1.0 - rm.a);
    // the water itself: deep colour, light through the crests, and what lies under it where it is clear
    vec3 deep = mix(uDeep, uTint * 0.035, uTintK * 0.55);
    vec3 scat = mix(uScat, uTint * 0.07, uTintK * 0.5);
    float crest = clamp(h / max(uWaveA, 0.05) * 1.3 + 0.35, 0.0, 1.6);
    vec2 sh = normalize(uSun.xz + 1e-4), vh = normalize(rd.xz + 1e-4);
    float sss = pow(max(dot(vh, sh), 0.0), 4.0) * smoothstep(-0.05, 0.25, uSun.y);
    vec3 light = amb * 6.0 + uSunC * 0.02 * max(uSun.y, 0.0) + uMoonC * 0.02;
    vec3 body = deep * light + scat * crest * (uSunC * 0.004 * max(uSun.y, 0.0) * (0.35 + 1.8 * sss) + amb * 0.9) * min(uWaveA * 3.0, 1.0);
    // looking into the water: the bottom, plants, fish, through as much water as lies between
    vec2 ruv = suv - N.xz * 0.03 / (1.0 + t * 0.05);
    vec4 under = texture(uMesh, ruv);
    float tu = under.a > 0.0 ? viewT(texture(uMeshDepth, ruv).r, rd) : 1e9;
    if (tu < t) { under = mesh; tu = tm; }
    float thick = tu - t;
    if (under.a > 0.0 && thick < 400.0) {
      vec3 bp = ro + rd * tu;
      vec3 trans = exp(-uClarity * vec3(0.45, 0.12, 0.08) * thick * 3.0);
      vec3 seen = under.rgb;
      if (uCaustic > 0.0) seen *= 1.0 + uCaustic * caustic(bp.xz) * 2.2 * max(uSun.y, 0.0) * exp(-max(uSea - bp.y, 0.0) * 0.25);
      body = mix(body, seen * trans, exp(-uClarity * thick * 0.6));
      // where the water meets the land: a line of foam that comes and goes
      if (uShore > 0.0) {
        float sf = smoothstep(0.35, 0.0, thick) * smoothstep(0.3, 0.75, n21(p.xz * 2.0 + uTime * 0.4) * 0.6 + n21(p.xz * 7.0 - uTime * 0.3) * 0.4 + 0.25 * sin(uTime * 0.8 + p.x * 0.3));
        body = mix(body, light * 0.11, sf * uShore);
      }
    }
    col = mix(body, refl, F) + spec;
    // floating duckweed and lily leaves (the bayou), pushed apart by anything moving through
    if (uWeed > 0.0) {
      float pushed = clamp(length(g) * 6.0, 0.0, 1.0);
      float wd = smoothstep(0.45, 0.62, fbm4(p.xz * 0.35) + 0.15 * n21(p.xz * 3.0)) * uWeed * (1.0 - pushed);
      vec3 wc = uWeedCol * (uSunC * 0.05 * max(uSun.y, 0.0) * 0.7 + amb * 0.75);
      col = mix(col, wc, wd);
    }
    // foam on the tallest crests, close in
    float foam = smoothstep(0.42, 0.85, h / max(uWaveA, 0.05)) * smoothstep(0.35, 0.8, n21(p.xz * 1.6 + uTime * 0.25) * 0.6 + n21(p.xz * 5.1 - uTime * 0.4) * 0.4);
    foam *= exp(-t * 0.004) * uFoam;
    col = mix(col, (amb * 1.2 + uSunC * 0.04 * max(uSun.y, 0.0) + uMoonC * 0.04) * 0.85, foam * 0.7);
    col += glow * 1.15 / uExpo;
    float ice = iceAt(p.xz);
    if (ice > 0.0) col = mix(col, shadeIce(vec3(p.x, uSea, p.z), rd, amb, t), ice);
    col = air(col, p, t, rd, haze);
  } else {
    // the sky
    col = skyBase(rd);
    vec4 cl = texture(uCloudV, suv);
    vec3 back = sunDisc(rd) + moonDisc(rd) + nightSky(rd, suv, true);
    col = col * mix(1.0, cl.a, 0.92) + back * cl.a + cl.rgb;
    if (uHills == 1 && rd.y < hill(rd)) col = hillCol(amb, haze);
  }

  if (veilOnly && mesh.a > 0.0) col = col * (1.0 - mesh.a) + mesh.rgb;

  // light shafts: where clouds break in front of a low sun, its light streams through the air
  if (uSunScreen.z > 0.0) {
    vec2 sp = uSunScreen.xy;
    float ray = 0.0;
    for (int i = 0; i < 20; i++) {
      vec2 q = mix(suv, sp, (float(i) + h21(fc + float(i))) / 20.0);
      if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) continue;
      vec4 c2 = texture(uCloudV, q);
      float m = texture(uMesh, q).a;
      ray += c2.a * (1.0 - m);
    }
    ray /= 20.0;
    float near = exp(-length((suv - sp) * vec2(uRes.x / uRes.y, 1.0)) * 1.6);
    col += uSunC * 0.0045 * ray * near * uSunScreen.z;
  }

  // night vision: in dim light the eye loses colour and everything leans blue (the Purkinje shift); bright lights
  // (the moon, the brightest stars, the assistant's glowing rings, a lantern) keep their colour
  float lumS = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, lumS * vec3(0.58, 0.76, 1.18), uNight * 0.82 * (1.0 - smoothstep(0.012, 0.07, lumS)));

  col *= uExpo;
  col = aces(col);
  col = pow(col, vec3(1.0 / 2.2));
  col *= 1.0 - 0.22 * pow(length(uv * vec2(0.8, 1.0)), 2.2);
  col += (h21(fc + fract(uTime) * 100.0) - 0.5) / 255.0;
  o = vec4(col, 1.0);
}`;

// the last step while a scene changes: two finished pictures, one fading into the other
export const BLEND_FS = /* glsl */`
precision highp float;
out vec4 o;
uniform sampler2D uA, uB;
uniform vec2 uRes;
uniform float uK;
void main() { vec2 uv = gl_FragCoord.xy / uRes; o = mix(texture(uA, uv), texture(uB, uv), smoothstep(0.0, 1.0, uK)); }`;
