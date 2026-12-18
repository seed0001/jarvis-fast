// The water view's engine: one canvas, drawn by three.js in passes.
//   1. the sky's light (scattering) into a small map, a few times a second
//   2. the clouds: a real volume, for the view at half size, and for the whole dome (the water mirrors that)
//   3. the stars (each at its real place), the planets and shooting stars, as points
//   4. the scene's things (terrain, trees, rocks, animals) by three.js, with depth; and once more mirrored in the water
//   5. everything put together: sky, sun, moon, stars and Milky Way, the water (waves, the assistant's rings, reflections, what is
//      under it), the terrace of scene 1, and the air between you and all of it
// A scene (list.js) says where on Earth it is, which way you look, its water and air, and builds its things.
import * as THREE from 'three';
import * as S from './shaders.js';
import * as astro from './astro.js';
import { makeCloudNoise } from './noise.js';
import { Kit } from './kit.js';

const BASE = new URL('./', import.meta.url).href;
const lin = (hex) => { const n = parseInt(String(hex).replace('#', '').padEnd(6, '0').slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255) ** 2.2); };
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The air's colouring of the sun's light by the time it reaches the ground (the same air as the sky shader).
function trans(L, turbid = 1) {
  const RE = 6360e3, RA = 6420e3, y0 = RE + 60;
  const b = y0 * L[1], c = y0 * y0 - RA * RA;
  const t = -b + Math.sqrt(b * b - c);
  const s = t / 12;
  let r = 0, m = 0;
  for (let i = 0; i < 12; i++) {
    const k = s * (i + 0.5);
    const h = Math.hypot(L[0] * k, y0 + L[1] * k, L[2] * k) - RE;
    r += Math.exp(-h / 7994) * s; m += Math.exp(-h / 1200) * s;
  }
  const horizon = Math.max(0, Math.min(1, (L[1] + 0.035) / 0.05));
  const OZ = [2.04e-6, 4.97e-6, 1.95e-7];
  return [5.8e-6, 13.5e-6, 33.1e-6].map((br, i) => Math.exp(-((br + OZ[i]) * r + 21e-6 * turbid * 1.1 * m)) * horizon);
}

// Star colour from B-V: temperature (Ballesteros), then the colour of a black body at it (linear RGB, luminance 1).
function bvToRgb(bv) {
  const T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
  const t = T / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * (t - 60) ** -0.1332; g = 288.12 * (t - 60) ** -0.0755; b = 255; }
  const c = [r, g, b].map((v) => (Math.max(0, Math.min(255, v)) / 255) ** 2.2);
  const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return c.map((v) => v / Math.max(l, 1e-3));
}

function fullscreen(material) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const m = new THREE.Mesh(g, material);
  m.frustumCulled = false;
  const scene = new THREE.Scene(); scene.add(m);
  return scene;
}
const raw = (fs, uniforms) => new THREE.RawShaderMaterial({ vertexShader: S.FULLSCREEN_VS, fragmentShader: fs, uniforms, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false });

export async function createEngine(canvas, { onNote = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the composite writes finished colour
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.localClippingEnabled = false;
  const gl = renderer.getContext();
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const HF = THREE.HalfFloatType;

  // ---- the sky's light ----
  const SKY_W = 256, SKY_H = 128;
  const skyRT = new THREE.WebGLRenderTarget(SKY_W, SKY_H, { type: HF, depthBuffer: false, wrapS: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const skyU = { uSize: { value: new THREE.Vector2(SKY_W, SKY_H) }, uSun: { value: new THREE.Vector3() }, uMoon: { value: new THREE.Vector3() }, uSunI: { value: 22 }, uMoonI: { value: 0 }, uEnc: { value: 1 }, uTurbid: { value: 1 }, uGlow: { value: 1 } };
  const skyScene = fullscreen(raw(S.SKY_LUT_FS, skyU));
  const skyPix = new Uint16Array(SKY_W * SKY_H * 4);

  // ---- the clouds ----
  const noiseTex = makeCloudNoise(THREE, 64);
  const cloudCommon = () => ({
    uNoise: { value: noiseTex }, uSky: { value: skyRT.texture }, uTime: { value: 0 }, uDec: { value: 1 },
    uCov: { value: 0.45 }, uKind: { value: 1 }, uBase: { value: 1500 }, uTop: { value: 3600 }, uStorm: { value: 0 }, uCirrus: { value: 0.5 },
    uSun: { value: new THREE.Vector3() }, uSunC: { value: new THREE.Vector3() }, uMoon: { value: new THREE.Vector3() }, uMoonC: { value: new THREE.Vector3() },
    uWind: { value: new THREE.Vector2(1, 0.35) }, uCamPos: { value: new THREE.Vector3() },
  });
  const cvU = { ...cloudCommon(), uRes: { value: new THREE.Vector2() }, uCamF: { value: new THREE.Vector3() }, uCamR: { value: new THREE.Vector3() }, uCamU: { value: new THREE.Vector3() }, uFocal: { value: 1.05 }, uSteps: { value: 56 } };
  const cdU = { ...cloudCommon(), uSize: { value: new THREE.Vector2(512, 160) } };
  const cloudViewScene = fullscreen(raw(S.CLOUD_VIEW_FS, cvU));
  const cloudDomeScene = fullscreen(raw(S.CLOUD_DOME_FS, cdU));
  const cloudDomeRT = new THREE.WebGLRenderTarget(512, 160, { type: HF, depthBuffer: false, wrapS: THREE.RepeatWrapping });
  let cloudViewRT = null;

  // ---- the stars ----
  const kit = new Kit(THREE, renderer, BASE);
  const starBuf = await (await fetch(BASE + 'assets/sky/stars.bin')).arrayBuffer();
  const starData = new Float32Array(starBuf);
  const nStars = starData.length / 4;
  const PLANETS = 5, METEOR_PTS = 6 * 48;
  const total = nStars + PLANETS + METEOR_PTS;
  const aEq = new Float32Array(total * 3), aMag = new Float32Array(total), aCol = new Float32Array(total * 3), aSeed = new Float32Array(total);
  for (let i = 0; i < nStars; i++) {
    const ra = starData[i * 4], dec = starData[i * 4 + 1];
    aEq.set(astro.raDecToEq(ra, dec), i * 3);
    aMag[i] = starData[i * 4 + 2];
    aCol.set(bvToRgb(starData[i * 4 + 3]), i * 3);
    aSeed[i] = (Math.sin(i * 12.9898) * 43758.5453) % 1;
  }
  for (let i = nStars; i < total; i++) { aMag[i] = 30; aCol.set([1, 1, 1], i * 3); aSeed[i] = 0.5; }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('aEq', new THREE.BufferAttribute(aEq, 3));
  starGeo.setAttribute('aMag', new THREE.BufferAttribute(aMag, 1));
  starGeo.setAttribute('aCol', new THREE.BufferAttribute(aCol, 3));
  starGeo.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 1));
  starGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3));
  starGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
  const starU = { uEq: { value: new THREE.Matrix3() }, uCamPos: { value: new THREE.Vector3() }, uTime: { value: 0 }, uLim: { value: 6.3 }, uPx: { value: 1 }, uGain: { value: 0.32 }, uTwinkle: { value: 1 }, uCube: { value: 0 } };
  const starMat = new THREE.RawShaderMaterial({ vertexShader: S.STAR_VS, fragmentShader: S.STAR_FS, uniforms: starU, glslVersion: THREE.GLSL3, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false });
  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.frustumCulled = false;
  const starScene = new THREE.Scene(); starScene.add(starPoints);
  let starRT = null;
  const starCubeRT = new THREE.WebGLCubeRenderTarget(512, { type: HF });
  const cubeCam = new THREE.CubeCamera(0.5, 100000, starCubeRT);
  starScene.add(cubeCam);
  let cubeAt = -1e9;
  // shooting stars: up to six at once, each a streak of points
  const meteors = [];
  function spawnMeteor(sky, now, place) {
    const showers = astro.showersOn(now);
    let radiant = null, speed = 0.5 + Math.random() * 0.6;
    const sporadicRate = 6; // an ordinary dark night: about six an hour
    const rates = showers.map((s) => s.zhr * s.k);
    const totalRate = sporadicRate + rates.reduce((a, b) => a + b, 0);
    let r = Math.random() * totalRate;
    for (let i = 0; i < showers.length; i++) { if ((r -= rates[i]) < 0) { radiant = showers[i]; break; } }
    let start, dir;
    const rnd = () => { const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2; return [Math.sqrt(1 - u * u) * Math.cos(th), Math.abs(u) * 0.8 + 0.2, Math.sqrt(1 - u * u) * Math.sin(th)]; };
    start = rnd(); const n = Math.hypot(...start); start = start.map((v) => v / n);
    if (radiant) {
      const rv = astro.apply(sky.M, astro.raDecToEq(radiant.ra * Math.PI / 180, radiant.dec * Math.PI / 180));
      if (rv[1] < -0.1) return; // its radiant is below the horizon: none from it now
      // away from the radiant, along the great circle through it
      const d = start.map((v, i) => v - rv[i] * (start[0] * rv[0] + start[1] * rv[1] + start[2] * rv[2]));
      const dn = Math.hypot(...d) || 1; dir = d.map((v) => v / dn);
      speed = 0.7 + Math.random() * 0.5;
    } else {
      const t = rnd(); const c = [start[1] * t[2] - start[2] * t[1], start[2] * t[0] - start[0] * t[2], start[0] * t[1] - start[1] * t[0]];
      const cn = Math.hypot(...c) || 1; dir = c.map((v) => v / cn);
    }
    const mag = -1 - Math.random() * 2.5 + Math.random() * Math.random() * 6; // most faint, a few bright
    meteors.push({ start, dir, born: performance.now() / 1000, life: 0.35 + Math.random() * 0.9, len: 0.12 + Math.random() * 0.25, speed, mag, green: mag < -1.5 });
    if (meteors.length > 6) meteors.shift();
  }
  // the time each meteor slot was last used, so streak points go back to nothing
  function updateMeteorPoints(sky) {
    const now = performance.now() / 1000;
    const inv = new THREE.Matrix3().fromArray(sky.M).transpose();
    for (let k = 0; k < 6; k++) {
      const m = meteors[k];
      for (let j = 0; j < 48; j++) {
        const idx = nStars + PLANETS + k * 48 + j;
        if (!m) { aMag[idx] = 30; continue; }
        const age = (now - m.born) / m.life;
        if (age > 1.3) { aMag[idx] = 30; continue; }
        const head = Math.min(age, 1) * m.len * m.speed * 3;
        const along = head - (j / 47) * m.len * 0.6 * Math.min(1, age * 3);
        if (along < 0) { aMag[idx] = 30; continue; }
        const v = m.start.map((s, i) => s + m.dir[i] * along);
        const vn = Math.hypot(...v);
        const w = new THREE.Vector3(v[0] / vn, v[1] / vn, v[2] / vn).applyMatrix3(inv);
        aEq.set([w.x, w.y, w.z], idx * 3);
        const fadeTail = j / 47, flare = Math.sin(Math.min(age, 1) * Math.PI);
        aMag[idx] = m.mag + 0.8 + fadeTail * 4 - Math.log10(Math.max(flare, 0.02)) * 2.5 + (age > 1 ? (age - 1) * 12 : 0);
        aCol.set(m.green ? [0.7, 1.35, 0.8] : [1.05, 1, 0.92], idx * 3);
      }
    }
  }

  // ---- the composite ----
  const tex = (url, srgb = true) => { const t = new THREE.TextureLoader().load(url); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); return t; };
  const milkyTex = tex(BASE + 'assets/sky/milkyway.jpg', false); milkyTex.wrapT = THREE.ClampToEdgeWrapping;
  const moonTex = tex(BASE + 'assets/sky/moon.jpg', true);
  const texSet = (name) => ({ c: tex(`${BASE}assets/tex/${name}/color.jpg`), n: tex(`${BASE}assets/tex/${name}/normal.jpg`, false), r: tex(`${BASE}assets/tex/${name}/arm.jpg`, false) });
  const marble = texSet('marble_01'), floor = texSet('seaworn_stone_tiles');
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); blank.needsUpdate = true;
  const V3 = () => ({ value: new THREE.Vector3() });
  const U = {
    uRes: { value: new THREE.Vector2() }, uTime: { value: 0 }, uDec: { value: 1 }, uExpo: { value: 1 }, uNight: { value: 0 }, uFocal: { value: 1.05 }, uNear: { value: 0.1 }, uFar: { value: 60000 },
    uSky: { value: skyRT.texture }, uCloudV: { value: blank }, uCloudDome: { value: cloudDomeRT.texture }, uMesh: { value: blank }, uMeshDepth: { value: blank }, uRefl: { value: blank },
    uStars: { value: blank }, uStarCube: { value: starCubeRT.texture }, uMilky: { value: milkyTex }, uMoonTex: { value: moonTex },
    uSun: V3(), uSunC: V3(), uMoon: V3(), uMoonC: V3(), uCelPole: V3(), uEclPole: V3(), uWorldToEq: { value: new THREE.Matrix3() },
    uMilkyK: { value: 0.0045 }, uAirglow: { value: 0.0004 }, uAurora: { value: 0 }, uDark: { value: 1 }, uMoonR: { value: 0.0145 },
    uCamPos: V3(), uCamF: V3(), uCamR: V3(), uCamU: V3(), uSunScreen: V3(),
    uSea: { value: -4 }, uWaveA: { value: 1 }, uWaveF: { value: 0.155 }, uWaveN: { value: 38 }, uClarity: { value: 1 }, uFoam: { value: 1 }, uShore: { value: 0 }, uWeed: { value: 0 }, uCaustic: { value: 0 }, uSeaFar: { value: 7000 }, uChop: { value: 1 },
    uIce: { value: new THREE.Vector4(0, 0, 1, 1) }, uIceOn: { value: 0 },
    uDeep: { value: new THREE.Vector3(0.0035, 0.013, 0.024) }, uScat: { value: new THREE.Vector3(0.012, 0.07, 0.062) }, uWeedCol: { value: new THREE.Vector3(0.12, 0.22, 0.05) }, uWaveDir: { value: new THREE.Vector2(0, -1) },
    uFog: { value: new THREE.Vector4(0.00026, 400, 0, 20) }, uMistCol: V3(), uHaze: { value: 0.3 },
    uTerrace: { value: 0 }, uHills: { value: 0 },
    uMarbleC: { value: marble.c }, uMarbleN: { value: marble.n }, uMarbleR: { value: marble.r }, uFloorC: { value: floor.c }, uFloorN: { value: floor.n }, uFloorR: { value: floor.r },
    uRing: { value: Array.from({ length: 32 }, () => new THREE.Vector4()) }, uRingC: { value: Array.from({ length: 32 }, () => new THREE.Vector4()) }, uRings: { value: 0 },
    uTint: V3(), uTintK: { value: 0 },
  };
  const compScene = fullscreen(raw(S.COMPOSITE_FS, U));
  const blendU = { uA: { value: null }, uB: { value: null }, uRes: { value: new THREE.Vector2() }, uK: { value: 0 } };
  const blendScene = fullscreen(raw(S.BLEND_FS, blendU));

  // ---- the camera ----
  // near 0.25 m, far 80 km: the farthest land is 60 km, so empty pixels (depth 1) are told apart from it
  const camera = new THREE.PerspectiveCamera(2 * Math.atan(0.5 / 1.05) * 180 / Math.PI, 1, 0.25, 80000);

  // ---- render targets that follow the canvas size ----
  let W = 0, H = 0, meshRT = null, reflRT = null, outA = null, outB = null;
  function sizeTargets(w, h) {
    if (w === W && h === H) return;
    W = w; H = h;
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    for (const t of [meshRT, reflRT, cloudViewRT, starRT, outA, outB]) t?.dispose();
    const depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
    meshRT = new THREE.WebGLRenderTarget(w, h, { type: HF, samples: 4, depthTexture });
    reflRT = new THREE.WebGLRenderTarget(Math.max(2, w >> 1), Math.max(2, h >> 1), { type: HF, samples: 2 });
    cloudViewRT = new THREE.WebGLRenderTarget(Math.max(2, Math.round(w * 0.75)), Math.max(2, Math.round(h * 0.75)), { type: HF, depthBuffer: false }); // sharp enough to keep the cloud edges crisp
    starRT = new THREE.WebGLRenderTarget(w, h, { type: HF, depthBuffer: false });
    outA = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    outB = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }

  // ---- scenes ----
  const { SCENES } = await import('./list.js');
  const live = new Map(); // id -> { def, root, mirror, lights, state }
  let current = null, fading = null; // fading: { from, to, start }

  async function load(id) {
    if (live.has(id)) return live.get(id);
    const def = SCENES.find((s) => s.id === id) ?? SCENES[0];
    const root = new THREE.Scene();
    const world = new THREE.Group(); root.add(world);
    const sunL = new THREE.DirectionalLight(0xffffff, 1);
    sunL.castShadow = true;
    sunL.shadow.mapSize.set(4096, 4096);
    sunL.shadow.bias = -0.0004; sunL.shadow.normalBias = 0.02;
    const sb = def.shadowBox ?? { x: 0, z: 30, r: 60 };
    Object.assign(sunL.shadow.camera, { left: -sb.r, right: sb.r, top: sb.r, bottom: -sb.r, near: 1, far: 4000 });
    sunL.shadow.camera.updateProjectionMatrix();
    const moonL = new THREE.DirectionalLight(0xffffff, 0);
    const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
    world.add(sunL, sunL.target, moonL, moonL.target, hemi);
    sunL.target.position.set(sb.x, def.water?.level ?? 0, sb.z);
    moonL.target.position.copy(sunL.target.position);
    const ctx = kit.context({ world, def, addRing: (x, z, amp = 0.05) => ringsOf(id).push({ x, z, born: clock(), amp, col: [0, 0, 0], glow: -1 }) });
    const state = { rings: [] };
    const S2 = { id, def, root, world, sunL, moonL, hemi, state, built: null };
    live.set(id, S2);
    onNote(`Building ${def.name}...`);
    const own = await def.build(ctx);
    S2.ctx = ctx;
    S2.built = { update: (life) => { ctx.done.update(life); own?.update?.(life); } };
    onNote('');
    return S2;
  }
  const ringsOf = (id) => live.get(id)?.state.rings ?? [];
  function unload(id) {
    const s = live.get(id);
    if (!s) return;
    s.root.traverse((o) => { o.geometry?.dispose?.(); });
    live.delete(id);
  }

  const t0 = performance.now();
  const clock = () => (performance.now() - t0) / 1000;
  let skyAt = 0, domeAt = 0, frameNo = 0;
  let ambient = { up: [0, 0, 0], hz: [0, 0, 0] };
  const meteorClock = { next: 0 };

  // read the sky map back (a few times a second) to light things drawn by three.js with the same sky
  function readAmbient() {
    renderer.readRenderTargetPixels(skyRT, 0, 0, SKY_W, SKY_H, skyPix);
    const f = THREE.DataUtils.fromHalfFloat;
    const at = (u, v) => { const x = Math.min(SKY_W - 1, Math.floor(u * SKY_W)), y = Math.min(SKY_H - 1, Math.floor(v * SKY_H)); const i = (y * SKY_W + x) * 4; return [f(skyPix[i]), f(skyPix[i + 1]), f(skyPix[i + 2])]; };
    const avg = (v) => { const s = [0, 0, 0]; for (let i = 0; i < 16; i++) { const c = at(i / 16, v); s[0] += c[0]; s[1] += c[1]; s[2] += c[2]; } return s.map((x) => x / 16); };
    ambient = { up: avg(0.98), hz: avg(Math.sqrt(Math.asin(0.2) / (Math.PI / 2))) };
  }

  // what one scene looks like now: sets everything up and draws it into `target` (or the screen)
  function drawScene(s, frame, target) {
    const def = s.def;
    const sky = astro.skyFor(frame.date, def.place);
    const t = frame.t;
    const sunV = sky.sun, moonV = sky.moon;
    const turbid = def.air?.turbid ?? 1;
    const sunI = 22;
    const moonUp = moonV[1] > -0.12;
    const moonI = moonUp ? 22 * 0.006 * sky.illum * (0.4 + 0.6 * sky.illum) : 0;
    const sunC = trans(sunV, turbid).map((v) => v * sunI);
    const moonC = moonUp ? trans(moonV, turbid).map((v) => v * moonI) : [0, 0, 0];
    const night = smooth(-0.02, -0.2, sunV[1]);
    const expo = 0.62 + (22 - 0.62) * smooth(0.12, -0.22, sunV[1]);

    // the sky map
    if (frame.skyDue) {
      skyU.uSun.value.fromArray(sunV); skyU.uMoon.value.fromArray(moonV);
      skyU.uSunI.value = sunV[1] > -0.3 ? sunI : 0; skyU.uMoonI.value = moonI; skyU.uTurbid.value = turbid;
      skyU.uGlow.value = def.sky?.glow ?? 1;
      renderer.setRenderTarget(skyRT); renderer.render(skyScene, ortho);
      readAmbient();
    }

    // the camera, with a slow sway
    const eye = def.eye ?? [0, 1.7, 0];
    const yaw = (def.yaw ?? 0) + 0.012 * Math.sin(t * 0.05), pitch = (def.pitch ?? -0.085) + 0.004 * Math.sin(t * 0.07);
    const F = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const R = new THREE.Vector3().crossVectors(F, new THREE.Vector3(0, 1, 0)).normalize();
    const Up = new THREE.Vector3().crossVectors(R, F);
    camera.position.fromArray(eye);
    camera.up.set(0, 1, 0);
    camera.lookAt(camera.position.clone().add(F));
    camera.updateMatrixWorld();

    // lights for three.js, in the same units as the shaders
    const desat = (c, k) => { const g = (c[0] + c[1] + c[2]) / 3; return c.map((v) => v + (g - v) * k); };
    const amb = ambient.up.map((v, i) => v * 0.8 + ambient.hz[i] * 0.35);
    const A = desat(amb, 0.45).map((v) => v * 0.8 * Math.PI);
    s.hemi.color.setRGB(A[0], A[1], A[2]); s.hemi.groundColor.setRGB(A[0] * 0.1, A[1] * 0.1, A[2] * 0.1); s.hemi.intensity = 1;
    // a low sun on the land reads gold, not orange (the same as on the terrace's stone)
    const sl = 0.2126 * sunC[0] + 0.7152 * sunC[1] + 0.0722 * sunC[2];
    const gold = def.goldSun ?? 0.6; // the mountains keep more of the real pink alpenglow
    const sunS = sunC.map((v, i) => (v + (sl * [1, 0.9, 0.72][i] - v) * gold) * 0.05 * Math.PI);
    s.sunL.color.setRGB(...sunS); s.sunL.intensity = sunV[1] > -0.02 ? 1 : 0;
    s.sunL.position.copy(s.sunL.target.position).addScaledVector(new THREE.Vector3(...sunV), 1500);
    s.moonL.color.setRGB(...moonC.map((v) => v * 0.05 * Math.PI)); s.moonL.intensity = moonUp ? 1 : 0;
    s.moonL.position.copy(s.moonL.target.position).addScaledVector(new THREE.Vector3(...moonV), 1500);

    // the scene's own life: animals, wind, rings
    const d0 = new Date(frame.date);
    const life = { t, dt: frame.dt, date: frame.date, hour: d0.getHours() + d0.getMinutes() / 60, sky, sun: sunV, moon: moonV, night, camera, scene: def };
    s.ctx.lightNow = A.map((v, i) => v / Math.PI + sunC[i] * 0.05 * Math.max(sunV[1], 0) + moonC[i] * 0.05 * Math.max(moonV[1], 0));
    s.ctx.pxScale = H * 1.05;
    s.built?.update?.(life);
    s.state.rings = s.state.rings.filter((r) => t - r.born < 16);

    // clouds
    const cl = def.clouds ?? {};
    const dayCloud = ((Math.sin(Math.floor(frame.date / 86400000) * 12.9898) * 43758.5453) % 1 + 1) % 1;
    for (const u of [cvU, cdU]) {
      u.uTime.value = t; u.uDec.value = 1;
      u.uCov.value = (cl.cover ?? 0.42) + (cl.vary ?? 0.2) * (dayCloud - 0.5);
      u.uKind.value = cl.kind ?? 1; u.uBase.value = cl.base ?? 1500; u.uTop.value = cl.top ?? 3600; u.uStorm.value = cl.storm ?? 0; u.uCirrus.value = cl.cirrus ?? 0.5;
      u.uSun.value.fromArray(sunV); u.uSunC.value.fromArray(sunC); u.uMoon.value.fromArray(moonV); u.uMoonC.value.fromArray(moonC);
      u.uWind.value.set(cl.wind?.[0] ?? 1, cl.wind?.[1] ?? 0.35); u.uCamPos.value.fromArray(eye);
    }
    cvU.uRes.value.set(cloudViewRT.width, cloudViewRT.height); cvU.uCamF.value.copy(F); cvU.uCamR.value.copy(R); cvU.uCamU.value.copy(Up);
    renderer.setRenderTarget(cloudViewRT); renderer.render(cloudViewScene, ortho);
    if (frame.domeDue) { renderer.setRenderTarget(cloudDomeRT); renderer.render(cloudDomeScene, ortho); }

    // stars, planets, meteors
    const M = new THREE.Matrix3().fromArray(sky.M);
    starU.uEq.value.copy(M); starU.uCamPos.value.copy(camera.position); starU.uTime.value = t;
    starU.uLim.value = def.sky?.limit ?? 6.3; starU.uTwinkle.value = def.sky?.twinkle ?? 1;
    sky.planets.forEach((p, i) => { aEq.set(astro.raDecToEq(p.ra, p.dec), (nStars + i) * 3); aMag[nStars + i] = p.mag; aCol.set(bvToRgb(p.bv), (nStars + i) * 3); aSeed[nStars + i] = -1; });
    if (night > 0.05) {
      if (t > meteorClock.next) { spawnMeteor(sky, frame.date, def.place); meteorClock.next = t + 30 + Math.random() * 600 / (1 + astro.showersOn(frame.date).reduce((a, s) => a + s.zhr * s.k / 20, 0)); }
    }
    updateMeteorPoints(sky);
    starGeo.attributes.aEq.needsUpdate = true; starGeo.attributes.aMag.needsUpdate = true; starGeo.attributes.aCol.needsUpdate = true; starGeo.attributes.aSeed.needsUpdate = true;
    starU.uPx.value = Math.max(0.85, H / 1100);
    renderer.setRenderTarget(starRT); renderer.setClearColor(0x000000, 0); renderer.clear();
    if (night > 0.003) renderer.render(starScene, camera);
    if (night > 0.003 && (t - cubeAt > 20 || frame.cubeDue)) {
      cubeAt = t; starU.uPx.value = 1; cubeCam.position.copy(camera.position);
      renderer.autoClear = true; renderer.setClearColor(0x000000, 0);
      cubeCam.update(renderer, starScene);
      renderer.autoClear = false;
    }

    // the things, and their mirror image in the water
    const level = def.water?.level ?? -4;
    renderer.setRenderTarget(meshRT); renderer.setClearColor(0x000000, 0); renderer.clear(true, true, true);
    renderer.render(s.root, camera);
    if (def.water && def.water.reflect !== false) {
      s.world.scale.y = -1; s.world.position.y = 2 * level; s.world.updateMatrixWorld(true);
      const shadowK = s.sunL.shadow.intensity; s.sunL.shadow.intensity = 0;
      renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), level + 0.03)];
      renderer.setRenderTarget(reflRT); renderer.clear(true, true, true);
      renderer.render(s.root, camera);
      renderer.clippingPlanes = [];
      s.sunL.shadow.intensity = shadowK;
      s.world.scale.y = 1; s.world.position.y = 0; s.world.updateMatrixWorld(true);
    }

    // put it all together
    U.uRes.value.set(W, H); U.uTime.value = t; U.uExpo.value = expo; U.uNight.value = night;
    U.uNear.value = camera.near; U.uFar.value = camera.far;
    U.uCloudV.value = cloudViewRT.texture; U.uMesh.value = meshRT.texture; U.uMeshDepth.value = meshRT.depthTexture; U.uRefl.value = reflRT.texture; U.uStars.value = starRT.texture;
    U.uSun.value.fromArray(sunV); U.uSunC.value.fromArray(sunC); U.uMoon.value.fromArray(moonV); U.uMoonC.value.fromArray(moonC);
    U.uCelPole.value.fromArray(sky.celPole); U.uEclPole.value.fromArray(sky.eclPole);
    U.uWorldToEq.value.copy(M).transpose();
    U.uMilkyK.value = def.sky?.milky ?? 0.035; U.uDark.value = def.sky?.dark ?? 0.7; U.uAirglow.value = 0.0004 * (def.sky?.dark ?? 0.7); U.uAurora.value = def.sky?.aurora ?? 0;
    U.uCamPos.value.copy(camera.position); U.uCamF.value.copy(F); U.uCamR.value.copy(R); U.uCamU.value.copy(Up);
    const w = def.water ?? { level: -1000 };
    U.uSea.value = w.level ?? -4; U.uWaveA.value = w.waves ?? 1; U.uWaveF.value = w.freq ?? 0.155; U.uWaveN.value = w.count ?? 38;
    U.uClarity.value = w.clarity ?? 1; U.uFoam.value = w.foam ?? 1; U.uShore.value = w.shore ?? 0; U.uWeed.value = w.weed ?? 0; U.uCaustic.value = w.caustic ?? 0;
    U.uSeaFar.value = w.far ?? 7000; U.uChop.value = w.chop ?? 1;
    U.uDeep.value.fromArray(w.deep ?? [0.0035, 0.013, 0.024]); U.uScat.value.fromArray(w.scatter ?? [0.012, 0.07, 0.062]);
    if (w.weedColor) U.uWeedCol.value.fromArray(w.weedColor);
    U.uIceOn.value = w.ice ? 1 : 0;
    if (w.ice) U.uIce.value.fromArray(w.ice);
    const wd = (w.dir ?? -90) * Math.PI / 180; U.uWaveDir.value.set(Math.cos(wd), Math.sin(wd));
    const air = def.air ?? {};
    const mist = typeof air.mist === 'function' ? air.mist(life) : (air.mist ?? 0);
    U.uFog.value.set(air.fog ?? 0.00026, air.fogHeight ?? 400, mist, air.mistTop ?? 18);
    U.uMistCol.value.fromArray(amb.map((v, i) => v * 1.3 + sunC[i] * 0.012 * Math.max(sunV[1], 0)));
    U.uHaze.value = air.haze ?? 0.3;
    U.uTerrace.value = def.terrace ? 1 : 0; U.uHills.value = def.hills ? 1 : 0;
    // the assistant's rings and the animals' rings together
    const rl = [...frame.rings.map((r) => ({ ...r, x: def.rings?.[r.kind]?.[0] + r.dx, z: def.rings?.[r.kind]?.[1] + r.dz })), ...s.state.rings].slice(-32);
    U.uRings.value = rl.length;
    rl.forEach((r, i) => { U.uRing.value[i].set(r.x, r.z, r.born, r.amp); U.uRingC.value[i].set(r.col[0], r.col[1], r.col[2], r.glow); });
    U.uTint.value.fromArray(frame.tint); U.uTintK.value = frame.tintK;
    // the sun on screen, for its light shafts
    const sp = new THREE.Vector3(...sunV).multiplyScalar(1000).add(camera.position).project(camera);
    const onScreen = sp.z < 1 && Math.abs(sp.x) < 1.6 && Math.abs(sp.y) < 1.6 && sunV[1] > -0.02;
    U.uSunScreen.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5, onScreen ? (cl.shafts ?? 1) * smooth(0.45, 0.02, sunV[1]) : 0);
    renderer.setRenderTarget(target); renderer.render(compScene, ortho);
  }

  function render(frame) {
    const w = canvas.width, h = canvas.height;
    sizeTargets(w, h);
    frameNo++;
    if (!current) return;
    if (fading) {
      const k = (performance.now() - fading.start) / fading.ms;
      if (k >= 1) { const old = fading.from; fading = null; if (old !== current.id) unload(old); }
      else {
        const a = live.get(fading.from);
        if (a) { drawScene(a, { ...frame, skyDue: true, domeDue: true, cubeDue: true }, outA); }
        drawScene(current, { ...frame, skyDue: true, domeDue: true, cubeDue: true }, outB);
        blendU.uA.value = outA.texture; blendU.uB.value = outB.texture; blendU.uRes.value.set(w, h); blendU.uK.value = a ? k : 1;
        renderer.setRenderTarget(null); renderer.render(blendScene, ortho);
        return;
      }
    }
    const now = performance.now();
    const skyDue = now - skyAt > 250 || !skyAt; if (skyDue) skyAt = now;
    const domeDue = frameNo % 4 === 0 || !domeAt; if (domeDue) domeAt = now;
    drawScene(current, { ...frame, skyDue, domeDue }, null);
  }

  async function setScene(id, { fade = true } = {}) {
    const from = current?.id;
    if (from === id) return;
    const s = await load(id);
    if (fade && from) fading = { from, start: performance.now(), ms: 2600 };
    else if (from) unload(from);
    current = s;
    cubeAt = -1e9; skyAt = 0;
  }

  return {
    THREE, renderer, scenes: SCENES.map((s) => ({ id: s.id, name: s.name })),
    setScene, render, clock, current: () => current?.id, live,
    dispose: () => renderer.dispose(),
  };
}
