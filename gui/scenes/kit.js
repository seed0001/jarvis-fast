// What the scenes are built with: ground, textures, models, trees, palms, grass, and the clock their wind and animals
// run on. A scene's build(ctx) gets one of these contexts (engine.js) and adds its things to ctx.world.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as BGU from 'three/addons/utils/BufferGeometryUtils.js';
import { Fauna } from './fauna.js';

// ---- noise in JS (for building ground): simplex 2D, fbm, ridged ----
const F2 = 0.5 * (Math.sqrt(3) - 1), G2 = (3 - Math.sqrt(3)) / 6;
function makeSimplex(seed = 1) {
  const perm = new Uint8Array(512);
  const p = Array.from({ length: 256 }, (_, i) => i);
  let s = seed * 9301 + 49297;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const grad = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
  return (x, y) => {
    const t = (x + y) * F2, i = Math.floor(x + t), j = Math.floor(y + t);
    const t0 = (i + j) * G2, x0 = x - (i - t0), y0 = y - (j - t0);
    const i1 = x0 > y0 ? 1 : 0, j1 = 1 - i1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let n = 0;
    for (const [dx, dy, gi] of [[x0, y0, perm[ii + perm[jj]]], [x1, y1, perm[ii + i1 + perm[jj + j1]]], [x2, y2, perm[ii + 1 + perm[jj + 1]]]]) {
      let tt = 0.5 - dx * dx - dy * dy;
      if (tt > 0) { tt *= tt; const g = grad[gi & 7]; n += tt * tt * (g[0] * dx + g[1] * dy); }
    }
    return 70 * n; // about -1..1
  };
}
export function noiseKit(seed) {
  const sn = makeSimplex(seed);
  const fbm = (x, z, oct = 5, lac = 2.0, gain = 0.5) => { let a = 1, f = 1, s = 0, n = 0; for (let i = 0; i < oct; i++) { s += a * sn(x * f, z * f); n += a; a *= gain; f *= lac; } return s / n; };
  const ridged = (x, z, oct = 6) => { let a = 1, f = 1, s = 0, n = 0, w = 1; for (let i = 0; i < oct; i++) { let v = 1 - Math.abs(sn(x * f, z * f)); v *= v * w; w = Math.min(1, v * 1.6); s += v * a; n += a; a *= 0.5; f *= 2.03; } return s / n; };
  return { sn, fbm, ridged };
}
export const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function rng(seed = 1) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export class Kit {
  constructor(THREE, renderer, base) {
    this.THREE = THREE; this.renderer = renderer; this.base = base;
    this.time = { value: 0 };
    this.sunDir = { value: new THREE.Vector3(0, 1, 0) };
    this.sunCol = { value: new THREE.Vector3() };
    this.wind = { value: 1 };
    this.models = new Map(); this.images = new Map(); this.arrays = new Map();
    this.gltf = new GLTFLoader();
    this.aniso = renderer.capabilities.getMaxAnisotropy();
  }
  tick(life) {
    this.time.value = life.t;
    this.sunDir.value.fromArray(life.sun);
  }

  // ---- images and textures ----
  image(url) {
    if (!this.images.has(url)) this.images.set(url, new Promise((ok, no) => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => ok(im); im.onerror = () => no(new Error(`could not load ${url}`)); im.src = url; }));
    return this.images.get(url);
  }
  async texture(url, srgb = true, repeat = true) {
    const T = this.THREE;
    const t = new T.Texture(await this.image(url));
    t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace;
    if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
    t.anisotropy = this.aniso; t.needsUpdate = true;
    return t;
  }
  set(name) { return { c: `${this.base}assets/tex/${name}/color.jpg`, n: `${this.base}assets/tex/${name}/normal.jpg`, a: `${this.base}assets/tex/${name}/arm.jpg` }; }
  async material(name, opts = {}) {
    const T = this.THREE, s = this.set(name);
    const [map, normalMap, arm] = await Promise.all([this.texture(s.c), this.texture(s.n, false), this.texture(s.a, false)]);
    for (const t of [map, normalMap, arm]) t.repeat.set(opts.repeat ?? 1, opts.repeat ?? 1);
    return new T.MeshStandardMaterial({ map, normalMap, roughnessMap: arm, aoMap: arm, metalness: 0, roughness: 1, color: opts.color ?? 0xffffff, side: opts.side ?? T.FrontSide });
  }
  // Several texture sets as three layered textures (colour, normal, arm), all at one size.
  async layers(names, size = 2048) {
    const key = names.join('|') + size;
    if (this.arrays.has(key)) return this.arrays.get(key);
    const T = this.THREE;
    const make = async (kind) => {
      const data = new Uint8Array(size * size * 4 * names.length);
      const cv = document.createElement('canvas'); cv.width = cv.height = size;
      const g = cv.getContext('2d', { willReadFrequently: true });
      for (let i = 0; i < names.length; i++) {
        const im = await this.image(this.set(names[i])[kind]);
        g.drawImage(im, 0, 0, size, size);
        data.set(g.getImageData(0, 0, size, size).data, i * size * size * 4);
      }
      const t = new T.DataArrayTexture(data, size, size, names.length);
      t.format = T.RGBAFormat; t.type = T.UnsignedByteType;
      t.wrapS = t.wrapT = T.RepeatWrapping; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter;
      t.generateMipmaps = true; t.anisotropy = this.aniso;
      t.colorSpace = kind === 'c' ? T.SRGBColorSpace : T.NoColorSpace;
      t.needsUpdate = true;
      return t;
    };
    const out = Promise.all(['c', 'n', 'a'].map(make)).then(([c, n, a]) => ({ c, n, a }));
    this.arrays.set(key, out);
    return out;
  }

  // ---- models ----
  model(name) {
    if (!this.models.has(name)) this.models.set(name, this.gltf.loadAsync(`${this.base}assets/models/${name}/${name}.gltf`).then((g) => g.scene));
    return this.models.get(name);
  }
  // A model's meshes, each as one geometry in the model's own frame (for instancing), with its material.
  async parts(name) {
    const T = this.THREE;
    const root = await this.model(name);
    root.updateMatrixWorld(true);
    const out = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld);
      out.push({ geometry: g, material: o.material });
    });
    const box = new T.Box3(); for (const p of out) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
    return { parts: out, box };
  }

  context({ world, def, addRing }) {
    const kit = this, T = this.THREE;
    const updaters = [];
    const ctx = {
      THREE: T, world, def, addRing, kit,
      level: def.water?.level ?? -1000,
      rng, noise: noiseKit, smooth,
      onUpdate: (fn) => updaters.push(fn),
      update: (life) => { kit.tick(life); for (const f of updaters) f(life); },
      material: (n, o) => kit.material(n, o),
      texture: (u, s, r) => kit.texture(u, s, r),
      ground: null,
    };
    ctx.fauna = new Fauna(T, ctx, kit);

    // ---- the ground: a fan of rings around the eye (as much detail on screen near and far), curved with the Earth ----
    ctx.terrain = async ({ height, layers, weights, scales = [0.25, 0.25, 0.25, 0.25], tints = [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]], rMin = 0.4, rMax = 24000, span = 160, segA = 1000, segR = 600, snowLayer = -1, origin = [0, 0], heading = 0, wet = true }) => {
      const [ox, oz] = origin;
      const half = span / 2 * Math.PI / 180, h0 = heading * Math.PI / 180;
      const nA = segA + 1, nR = segR + 1;
      const pos = new Float32Array(nA * nR * 3), nor = new Float32Array(nA * nR * 3), spl = new Float32Array(nA * nR * 4);
      const idx = new Uint32Array(segA * segR * 6);
      const R0 = 6371000;
      for (let j = 0; j < nR; j++) {
        const r = rMin * Math.pow(rMax / rMin, j / segR);
        const step = r * (Math.pow(rMax / rMin, 1 / segR) - 1);
        for (let i = 0; i < nA; i++) {
          const a = h0 - half + (i / segA) * 2 * half;
          const x = ox + Math.sin(a) * r, z = oz + Math.cos(a) * r;
          const e = Math.max(0.05, step * 0.5);
          const h = height(x, z);
          const hx = (height(x + e, z) - height(x - e, z)) / (2 * e), hz = (height(x, z + e) - height(x, z - e)) / (2 * e);
          const k = (j * nA + i);
          pos[k * 3] = x; pos[k * 3 + 1] = h - (r * r) / (2 * R0); pos[k * 3 + 2] = z;
          const nl = Math.hypot(hx, 1, hz);
          nor[k * 3] = -hx / nl; nor[k * 3 + 1] = 1 / nl; nor[k * 3 + 2] = -hz / nl;
          const slope = 1 - 1 / nl;
          const w = weights(x, z, h, slope, r);
          spl[k * 4] = w[0]; spl[k * 4 + 1] = w[1]; spl[k * 4 + 2] = w[2] ?? 0; spl[k * 4 + 3] = w[3] ?? 0;
        }
      }
      let q = 0;
      for (let j = 0; j < segR; j++) for (let i = 0; i < segA; i++) {
        const a = j * nA + i, b = a + 1, c = a + nA, d = c + 1;
        idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d;
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(pos, 3));
      g.setAttribute('normal', new T.BufferAttribute(nor, 3));
      g.setAttribute('splat', new T.BufferAttribute(spl, 4));
      g.setIndex(new T.BufferAttribute(idx, 1));
      g.computeBoundingSphere();
      const L = await kit.layers(layers);
      const mat = splatMaterial(T, L, { scales, tints, level: ctx.level, snowLayer, wet, kit });
      const mesh = new T.Mesh(g, mat);
      mesh.receiveShadow = true; mesh.castShadow = true;
      mesh.frustumCulled = false;
      world.add(mesh);
      ctx.ground = { height, mesh };
      return mesh;
    };
    ctx.heightAt = (x, z) => (ctx.ground ? ctx.ground.height(x, z) - (x * x + z * z) / (2 * 6371000) : 0);

    // ---- many copies of a model (Poly Haven), set on the ground, swaying if they are plants ----
    ctx.scatter = async (name, spots, { scale = [1, 1], sink = 0, wind = 0, snow = 0, shadow = true, tint = null, onWater = false, yRot = true } = {}) => {
      const { parts } = await kit.parts(name);
      const r = rng(spots.length * 7 + name.length);
      const mats = spots.map((s) => {
        const sc = Array.isArray(s.scale) ? s.scale : [s.scale ?? (scale[0] + (scale[1] - scale[0]) * r())];
        const y = s.y ?? (onWater ? ctx.level : ctx.heightAt(s.x, s.z)) - sink * sc[0];
        const m = new T.Matrix4().compose(new T.Vector3(s.x, y, s.z), new T.Quaternion().setFromEuler(new T.Euler(s.tilt ?? 0, yRot ? (s.rot ?? r() * Math.PI * 2) : (s.rot ?? 0), s.tilt2 ?? 0)), new T.Vector3(sc[0], sc[1] ?? sc[0], sc[2] ?? sc[0]));
        return m;
      });
      const meshes = parts.map((p) => {
        const mat = p.material.clone();
        if (tint) mat.color = new T.Color(tint);
        if (wind || snow) addWind(T, mat, kit, wind, { snow });
        const im = new T.InstancedMesh(p.geometry, mat, mats.length);
        mats.forEach((m, i) => im.setMatrixAt(i, m));
        im.castShadow = shadow; im.receiveShadow = true;
        im.computeBoundingSphere();
        world.add(im);
        return im;
      });
      return meshes;
    };

    // ---- trees from EZ-Tree, instanced ----
    ctx.trees = async (options, spots, { height = 15, wind = 0.6, leafTint, barkTint, snow = 0, moss = 0, variants = 3, shadow = true } = {}) => {
      const { Tree } = await import('@dgreenheck/ez-tree');
      const protos = [];
      for (let v = 0; v < variants; v++) {
        const tree = new Tree();
        if (typeof options === 'string') tree.loadPreset(options); else tree.loadFromJson(structuredClone(options));
        tree.options.seed = (tree.options.seed ?? 1) + v * 7919;
        if (leafTint != null) tree.options.leaves.tint = leafTint;
        if (barkTint != null) tree.options.bark.tint = barkTint;
        tree.generate();
        const bm = tree.branchesMesh, lm = tree.leavesMesh;
        bm.geometry.computeBoundingBox();
        const hgt = bm.geometry.boundingBox.max.y || 1;
        protos.push({ branches: bm.geometry, leaves: lm.geometry, barkMat: bm.material, leafMat: lm.material, unit: 1 / hgt });
      }
      const r = rng(spots.length * 13 + variants);
      const groups = protos.map(() => []);
      for (const s of spots) groups[Math.floor(r() * protos.length)].push(s);
      const out = [];
      protos.forEach((p, vi) => {
        const list = groups[vi];
        if (!list.length) return;
        const mats = list.map((s) => {
          const h = (s.height ?? height * (0.75 + 0.5 * r())) * p.unit;
          return new T.Matrix4().compose(new T.Vector3(s.x, s.y ?? ctx.heightAt(s.x, s.z) - 0.2, s.z), new T.Quaternion().setFromEuler(new T.Euler((r() - 0.5) * 0.06, r() * Math.PI * 2, (r() - 0.5) * 0.06)), new T.Vector3(h, h, h));
        });
        const bark = new T.MeshStandardMaterial({ map: p.barkMat.map ?? null, normalMap: p.barkMat.normalMap ?? null, aoMap: p.barkMat.aoMap ?? null, roughness: 0.95, color: p.barkMat.color ?? 0xffffff });
        const leaf = new T.MeshStandardMaterial({ map: p.leafMat.map ?? null, alphaTest: p.leafMat.alphaTest ?? 0.5, side: T.DoubleSide, color: p.leafMat.color ?? 0xffffff, roughness: 0.8 });
        addWind(T, bark, kit, wind * 0.3, { snow });
        addWind(T, leaf, kit, wind, { snow, leaf: true });
        for (const [geo, mat] of [[p.branches, bark], [p.leaves, leaf]]) {
          const im = new T.InstancedMesh(geo, mat, mats.length);
          mats.forEach((m, i) => im.setMatrixAt(i, m));
          im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere();
          world.add(im); out.push(im);
        }
        if (moss) out.push(...hangingMoss(T, ctx, p, mats, moss, kit));
      });
      return out;
    };

    // ---- palms: a curved ringed trunk and a crown of fronds, made here (no model has the right ones) ----
    ctx.palms = async (spots, { height = 12, date = false } = {}) => {
      const barkMat = await kit.material('palm_bark', { repeat: 1 });
      addWind(T, barkMat, kit, 0.15);
      const r = rng(spots.length * 31 + 5);
      const trunkGeos = [], frondGeos = [];
      for (const s of spots) {
        const h = s.height ?? height * (0.75 + 0.45 * r());
        const lean = s.lean ?? (0.08 + r() * 0.35) * h;
        const dir = s.dir ?? r() * Math.PI * 2;
        const base = new T.Vector3(s.x, s.y ?? ctx.heightAt(s.x, s.z) - 0.3, s.z);
        const pts = [];
        for (let i = 0; i <= 8; i++) { const k = i / 8; pts.push(new T.Vector3(Math.sin(dir) * lean * k * k, h * k, Math.cos(dir) * lean * k * k).add(base)); }
        const curve = new T.CatmullRomCurve3(pts);
        const trunk = new T.TubeGeometry(curve, 24, date ? 0.2 : 0.16, 10, false);
        // taper and the rings of old leaf bases
        const p = trunk.attributes.position, uv = trunk.attributes.uv;
        for (let i = 0; i < p.count; i++) {
          const k = uv.getX(i);
          const c = curve.getPoint(k);
          const v = new T.Vector3().fromBufferAttribute(p, i).sub(c);
          const ringy = 1 + 0.06 * Math.sin(k * h * (date ? 9 : 6) * Math.PI);
          v.multiplyScalar((1.25 - 0.45 * k) * ringy);
          p.setXYZ(i, c.x + v.x, c.y + v.y, c.z + v.z);
          uv.setXY(i, uv.getY(i) * 2, k * h * 0.5);
        }
        trunk.computeVertexNormals();
        trunkGeos.push(trunk);
        frondGeos.push(palmCrown(T, curve.getPoint(1), r, { fronds: date ? 26 : 16, len: date ? 4.2 : 4.8, droop: date ? 0.6 : 1.0 }));
      }
      const trunkMesh = new T.Mesh(BGU.mergeGeometries(trunkGeos), barkMat);
      const frondMat = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.7 });
      addWind(T, frondMat, kit, 1.0, { leaf: true, palm: true });
      const frondMesh = new T.Mesh(BGU.mergeGeometries(frondGeos), frondMat);
      for (const m of [trunkMesh, frondMesh]) { m.castShadow = true; m.receiveShadow = true; world.add(m); }
      return [trunkMesh, frondMesh];
    };

    // ---- spruces and firs: a narrow spire of drooping tiers with ragged edges (made here, light enough for thousands);
    // snow lies on the top of every tier ----
    // (far: fewer tiers and branches, for the thousands seen from a distance)
    ctx.spruces = (spots, { height = 18, snow = 0, shadow = true, variants = 4, color = [0.05, 0.11, 0.07], wind = 0.25, far = false } = {}) => {
      const r = rng(spots.length * 41 + 3);
      const protos = [];
      for (let v = 0; v < variants; v++) {
        const pos = [], col = [], idx = [];
        const add = (x, y, z, c) => { pos.push(x, y, z); col.push(c[0], c[1], c[2]); return pos.length / 3 - 1; };
        // the trunk, showing a little under the lowest tier
        const ts = 6, trunk = [0.32, 0.24, 0.18];
        for (let i = 0; i < ts; i++) {
          const a0 = (i / ts) * Math.PI * 2, a1 = ((i + 1) / ts) * Math.PI * 2;
          const b0 = add(Math.sin(a0) * 0.025, 0, Math.cos(a0) * 0.025, trunk), b1 = add(Math.sin(a1) * 0.025, 0, Math.cos(a1) * 0.025, trunk);
          const t0 = add(Math.sin(a0) * 0.006, 1, Math.cos(a0) * 0.006, trunk), t1 = add(Math.sin(a1) * 0.006, 1, Math.cos(a1) * 0.006, trunk);
          idx.push(b0, b1, t0, b1, t1, t0);
        }
        // the tiers: from wide at the bottom to a thin spire, each a drooping skirt of branches with a jagged rim
        // a narrow spire (an Engelmann spruce or subalpine fir is about a fifth as wide as it is tall), tiers close
        // together and uneven, every branch tip its own length and droop, some branches missing
        const tiers = far ? 9 + Math.floor(r() * 3) : 18 + Math.floor(r() * 6), seg = far ? 10 : 18;
        const slim = 0.1 + r() * 0.045;
        for (let t = 0; t < tiers; t++) {
          const k = t / (tiers - 1);
          const y = 0.1 + k * 0.88 + (r() - 0.5) * 0.015;
          const rad = slim * Math.pow(1 - k, 0.85) * (0.75 + r() * 0.5) + 0.01;
          const droop = rad * (0.6 + r() * 0.35);
          const shade = 0.7 + 0.4 * k + (r() - 0.5) * 0.2;
          const cTop = color.map((c) => c * shade * 1.15), cIn = color.map((c) => c * shade * 0.5);
          const hub = add(0, y + rad * 0.3, 0, cIn);
          const rim = [], mid = [];
          const turn = r() * Math.PI * 2;
          for (let i = 0; i < seg; i++) {
            const a = turn + (i / seg) * Math.PI * 2 + (r() - 0.5) * 0.25;
            const tip = i % 2 === 0;
            const rr = rad * (tip ? (r() < 0.18 ? 0.35 : 0.8 + r() * 0.45) : 0.4 + r() * 0.25); // tips, gaps, a broken one
            const dr = droop * (rr / rad) * (0.7 + r() * 0.6);
            rim.push(add(Math.sin(a) * rr, y - dr, Math.cos(a) * rr, cTop));
            mid.push(add(Math.sin(a) * rr * 0.5, y - dr * 0.25 + 0.004, Math.cos(a) * rr * 0.5, cTop.map((c, j) => (c + cIn[j]) / 2)));
          }
          for (let i = 0; i < seg; i++) {
            const j = (i + 1) % seg;
            idx.push(hub, mid[i], mid[j], mid[i], rim[i], rim[j], mid[i], rim[j], mid[j]);
          }
        }
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
        g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
        g.setIndex(idx); g.computeVertexNormals();
        protos.push(g);
      }
      const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: T.DoubleSide });
      addWind(T, mat, kit, wind, { snow, leaf: true });
      const groups = protos.map(() => []);
      for (const s of spots) groups[Math.floor(r() * protos.length)].push(s);
      const out = [];
      protos.forEach((g, vi) => {
        const list = groups[vi];
        if (!list.length) return;
        const im = new T.InstancedMesh(g, mat, list.length);
        const m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler();
        list.forEach((s, i) => {
          const h = s.height ?? height * (0.6 + 0.6 * r());
          e.set((r() - 0.5) * 0.04, r() * Math.PI * 2, (r() - 0.5) * 0.04);
          m.compose(new T.Vector3(s.x, s.y ?? ctx.heightAt(s.x, s.z) - 0.1, s.z), q.setFromEuler(e), new T.Vector3(h * (0.9 + r() * 0.2), h, h * (0.9 + r() * 0.2)));
          im.setMatrixAt(i, m);
        });
        im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere();
        world.add(im); out.push(im);
      });
      return out;
    };

    // ---- a leaf texture from EZ-Tree's own (ash, aspen, oak, pine), for leaf cards made here ----
    ctx.leafTexture = async (type = 'ash') => {
      const { Tree } = await import('@dgreenheck/ez-tree');
      const tr = new Tree();
      tr.loadPreset('Ash Small');
      tr.options.leaves.type = type;
      tr.options.branch.levels = 1;
      tr.generate();
      return tr.leavesMesh.material.map;
    };

    // ---- acacias (umbrella thorn): a short trunk splitting into limbs that fan out, under a flat wide crown ----
    ctx.acacias = async (spots, { height = 7, crown = 5.5 } = {}) => {
      const bark = await kit.material('bark_willow', { repeat: 1 });
      bark.color = new T.Color(0.62, 0.55, 0.48);
      addWind(T, bark, kit, 0.1);
      const leafMap = await ctx.leafTexture('ash');
      const r = rng(spots.length * 53 + 1);
      const woods = [], cards = [];
      const card = new T.PlaneGeometry(1, 1);
      for (const s of spots) {
        const h = s.height ?? height * (0.75 + 0.5 * r());
        const cw = s.crown ?? crown * (0.7 + 0.6 * r()) * h / height;
        const base = new T.Vector3(s.x, s.y ?? ctx.heightAt(s.x, s.z) - 0.2, s.z);
        const fork = h * (0.3 + r() * 0.15);
        const lean = new T.Vector3((r() - 0.5) * 0.6, 0, (r() - 0.5) * 0.6);
        const forkP = base.clone().add(new T.Vector3(lean.x, fork, lean.z));
        woods.push(new T.TubeGeometry(new T.CatmullRomCurve3([base, base.clone().add(new T.Vector3(lean.x * 0.4, fork * 0.5, lean.z * 0.4)), forkP]), 6, 0.22 * h / 7, 7, false));
        const limbs = 3 + Math.floor(r() * 3);
        const tops = [];
        for (let i = 0; i < limbs; i++) {
          const a = (i / limbs) * Math.PI * 2 + r() * 0.8;
          const out = cw * (0.45 + r() * 0.4);
          const top = forkP.clone().add(new T.Vector3(Math.sin(a) * out, h - fork - r() * 0.6, Math.cos(a) * out));
          const mid = forkP.clone().lerp(top, 0.5).add(new T.Vector3(0, -0.2, 0));
          woods.push(new T.TubeGeometry(new T.CatmullRomCurve3([forkP, mid, top]), 8, 0.12 * h / 7, 6, false));
          tops.push(top);
        }
        // the crown: a flat layer of leaf clusters, thin at the edge, a little domed; the cards face every way, so it
        // reads as a solid mat of leaves from the side as well as from below
        const n = Math.floor(520 * (cw / crown) ** 2);
        const m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler();
        const ctr = forkP.clone(); ctr.y = base.y + h;
        for (let i = 0; i < n; i++) {
          const rr = Math.sqrt(r()) * cw, a = r() * Math.PI * 2;
          const y = ctr.y + (1 - (rr / cw) ** 2) * 0.5 - r() * 0.9;
          e.set((r() - 0.5) * Math.PI, r() * Math.PI * 2, (r() - 0.5) * Math.PI * 0.6, 'YXZ');
          q.setFromEuler(e);
          const sz = 1.0 + r() * 0.9;
          m.compose(new T.Vector3(ctr.x + Math.sin(a) * rr, y, ctr.z + Math.cos(a) * rr), q, new T.Vector3(sz, sz, sz));
          cards.push(card.clone().applyMatrix4(m));
        }
      }
      const wood = new T.Mesh(BGU.mergeGeometries(woods), bark);
      const leaf = new T.MeshStandardMaterial({ map: leafMap, alphaTest: 0.5, side: T.DoubleSide, color: new T.Color(0.55, 0.62, 0.36), roughness: 0.85 });
      addWind(T, leaf, kit, 0.25, { leaf: true });
      const crownMesh = new T.Mesh(BGU.mergeGeometries(cards), leaf);
      for (const mm of [wood, crownMesh]) { mm.castShadow = true; mm.receiveShadow = true; world.add(mm); }
      return [wood, crownMesh];
    };

    // ---- grass: thousands of single blades, each bending in the wind ----
    ctx.grass = ({ count = 60000, radius = 60, density, height = [0.3, 0.7], color = [[0.32, 0.4, 0.12], [0.55, 0.5, 0.22]], width = 0.03, origin = [0, 0], span = 170, heading = 0, minR = 0.8 }) => {
      const blade = new T.BufferGeometry();
      const segs = 4, verts = [], idx = [];
      for (let i = 0; i <= segs; i++) { const k = i / segs, w = width * (1 - k * 0.9); verts.push(-w, k, 0, w, k, 0); }
      for (let i = 0; i < segs; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      blade.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
      blade.setIndex(idx); blade.computeVertexNormals();
      const mat = new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: 0.85 });
      addWind(T, mat, kit, 1.2, { grass: true });
      const im = new T.InstancedMesh(blade, mat, count);
      const r = rng(count + radius);
      const half = span / 2 * Math.PI / 180, h0 = heading * Math.PI / 180;
      let n = 0;
      const m = new T.Matrix4(), q = new T.Quaternion(), c = new T.Color();
      for (let tries = 0; tries < count * 4 && n < count; tries++) {
        const rr = minR + Math.sqrt(r()) * (radius - minR), a = h0 - half + r() * 2 * half;
        const x = origin[0] + Math.sin(a) * rr, z = origin[1] + Math.cos(a) * rr;
        const d = density ? density(x, z) : 1;
        if (r() > d) continue;
        const y = ctx.heightAt(x, z);
        if (y < ctx.level + 0.05) continue;
        const h = height[0] + (height[1] - height[0]) * r();
        q.setFromEuler(new T.Euler((r() - 0.5) * 0.5, r() * Math.PI, (r() - 0.5) * 0.5));
        m.compose(new T.Vector3(x, y - 0.02, z), q, new T.Vector3(1 + r() * 0.6, h, 1));
        im.setMatrixAt(n, m);
        const k = r(); c.setRGB(...color[0].map((v, i) => v + (color[1][i] - v) * k));
        im.setColorAt(n, c);
        n++;
      }
      im.count = n;
      im.castShadow = false; im.receiveShadow = true;
      im.computeBoundingSphere();
      world.add(im);
      return im;
    };

    // ---- spots: where to put things (in the view's fan), kept to ground the density likes ----
    ctx.spots = ({ count, rMin = 5, rMax = 200, span = 160, heading = 0, origin = [0, 0], seed = 1, where = () => true }) => {
      const r = rng(seed * 7 + count), out = [];
      const half = span / 2 * Math.PI / 180, h0 = heading * Math.PI / 180;
      for (let tries = 0; tries < count * 30 && out.length < count; tries++) {
        const rr = rMin + Math.sqrt(r()) * (rMax - rMin), a = h0 - half + r() * 2 * half;
        const x = origin[0] + Math.sin(a) * rr, z = origin[1] + Math.cos(a) * rr;
        if (where(x, z, ctx.heightAt(x, z), r)) out.push({ x, z });
      }
      return out;
    };

    ctx.done = { update: (life) => { ctx.update(life); ctx.fauna.update(life); } };
    return ctx;
  }
}

// ---- the ground's material: up to four texture layers blended by weight, projected from three sides on steep ground ----
function splatMaterial(T, L, { scales, tints, level, snowLayer, wet, kit }) {
  const mat = new T.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTC: { value: L.c }, uTN: { value: L.n }, uTA: { value: L.a }, uScale: { value: new T.Vector4(...scales) }, uLT: { value: tints.map((t) => new T.Vector3(...t)) }, uLevel: { value: level }, uSnow: { value: snowLayer }, uWetOn: { value: wet ? 1 : 0 }, uSunD: kit.sunDir, uTime: kit.time });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 splat;\nvarying vec4 vSplat;\nvarying vec3 vWP;\nvarying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat;\nvWP = (modelMatrix * vec4(position, 1.0)).xyz;\nvWN = normalize(mat3(modelMatrix) * normal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
precision highp sampler2DArray;
uniform sampler2DArray uTC, uTN, uTA;
uniform vec4 uScale;
uniform vec3 uLT[4];
uniform float uLevel, uWetOn, uTime;
uniform int uSnow;
uniform vec3 uSunD;
varying vec4 vSplat;
varying vec3 vWP;
varying vec3 vWN;
vec3 gAlb; vec3 gN; vec3 gArm; float gWet; float gSnowW;
float th31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
// one layer, sampled at two sizes (so nothing repeats in a pattern), from up to three sides
void layer(int i, float w, vec3 bw) {
  if (w < 0.004) return;
  float s = uScale[i];
  vec3 c = vec3(0.0), n = vec3(0.0), a = vec3(0.0);
  vec3 N = normalize(vWN);
  if (bw.y > 0.01) {
    vec2 uv = vWP.xz * s, uv2 = vWP.xz * s * 0.21 + 0.37;
    vec3 cc = mix(texture(uTC, vec3(uv, float(i))).rgb, texture(uTC, vec3(uv2, float(i))).rgb, 0.35);
    vec3 tn = texture(uTN, vec3(uv, float(i))).xyz * 2.0 - 1.0;
    c += cc * bw.y; n += vec3(tn.x, 0.0, tn.y) * sign(N.y) * bw.y; a += texture(uTA, vec3(uv, float(i))).rgb * bw.y;
  }
  if (bw.x > 0.01) {
    vec2 uv = vWP.zy * s;
    vec3 tn = texture(uTN, vec3(uv, float(i))).xyz * 2.0 - 1.0;
    c += texture(uTC, vec3(uv, float(i))).rgb * bw.x; n += vec3(0.0, tn.y, tn.x) * bw.x; a += texture(uTA, vec3(uv, float(i))).rgb * bw.x;
  }
  if (bw.z > 0.01) {
    vec2 uv = vWP.xy * s;
    vec3 tn = texture(uTN, vec3(uv, float(i))).xyz * 2.0 - 1.0;
    c += texture(uTC, vec3(uv, float(i))).rgb * bw.z; n += vec3(tn.x, tn.y, 0.0) * bw.z; a += texture(uTA, vec3(uv, float(i))).rgb * bw.z;
  }
  gAlb += c * uLT[i] * w; gN += n * w; gArm += a * w;
}`)
      .replace('#include <map_fragment>', `
{
  vec4 W = max(vSplat, 0.0);
  // sharpen the blend with each layer's own brightness: stones show through sand where they stand higher
  W /= max(W.x + W.y + W.z + W.w, 1e-3);
  vec3 an = abs(normalize(vWN)); vec3 bw = pow(an, vec3(6.0)); bw /= (bw.x + bw.y + bw.z);
  gAlb = vec3(0.0); gN = vec3(0.0); gArm = vec3(0.0);
  layer(0, W.x, bw); layer(1, W.y, bw); layer(2, W.z, bw); layer(3, W.w, bw);
  // slow variation in colour over the land, so far fields don't look flat
  float macro = 0.86 + 0.28 * th31(floor(vWP * 0.02)) * 0.0 + 0.14 * sin(vWP.x * 0.013 + sin(vWP.z * 0.009) * 2.0);
  gAlb *= macro;
  gSnowW = uSnow == 0 ? W.x : uSnow == 1 ? W.y : uSnow == 2 ? W.z : uSnow == 3 ? W.w : 0.0;
  // wet near the water: darker, shinier
  gWet = uWetOn * smoothstep(uLevel + 0.32, uLevel + 0.03, vWP.y);
  gAlb *= mix(1.0, 0.52, gWet);
  diffuseColor.rgb *= gAlb;
}`)
      .replace('#include <normal_fragment_maps>', `
{
  vec3 nw = normalize(normalize(vWN) + gN * 0.9);
  normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(clamp(gArm.g, 0.05, 1.0), 0.12, gWet * 0.85);')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= mix(1.0, gArm.r, 0.85);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
// snow glitters: single crystals catching the sun as you look
if (gSnowW > 0.05 && uSunD.y > 0.0) {
  vec3 V = normalize(cameraPosition - vWP);
  float g = th31(floor(vWP * 85.0));
  float k = step(0.996, fract(g * 17.13 + dot(V, vec3(5.1, 3.7, 4.3)) * 3.0));
  totalEmissiveRadiance += vec3(1.0) * k * gSnowW * max(uSunD.y, 0.0) * 0.6;
}`);
  };
  mat.customProgramCacheKey = () => 'splat4';
  return mat;
}

// ---- wind: plants sway, more at the top; leaves flutter; snow lies on top-facing surfaces ----
function addWind(T, mat, kit, strength, { snow = 0, leaf = false, grass = false, palm = false } = {}) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uTime = kit.time; sh.uniforms.uWind = { value: strength }; sh.uniforms.uSnowK = { value: snow }; sh.uniforms.uSunD = kit.sunDir;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime, uWind;\nvarying float vUp;\nvarying vec3 vWorldN;\nvarying vec3 vSP;')
      // thin blades take light from all round (they are lit through), not only on their flat face
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${grass ? 'objectNormal = normalize(objectNormal * 0.35 + vec3(0.0, 1.0, 0.0));' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec3 base = vec3(0.0);
  #ifdef USE_INSTANCING
  base = instanceMatrix[3].xyz;
  #endif
  float ph = base.x * 0.13 + base.z * 0.17;
  float hgt = max(position.y, 0.0);
  float k = uWind * ${grass ? '0.16' : '0.012'} * hgt * hgt;
  float gust = 0.6 + 0.4 * sin(uTime * 0.35 + base.x * 0.02);
  transformed.x += sin(uTime * ${grass ? '1.9' : '0.9'} + ph) * k * gust;
  transformed.z += sin(uTime * ${grass ? '1.4' : '0.7'} + ph * 1.3) * k * 0.6 * gust;
  ${leaf ? 'transformed += normal * sin(uTime * 4.0 + position.x * 3.0 + position.z * 2.0 + ph) * 0.012 * uWind;' : ''}
  ${palm ? 'transformed.y += sin(uTime * 1.6 + ph + position.x) * 0.04 * uWind * hgt * 0.1;' : ''}
  vUp = hgt;
  vWorldN = normalize(mat3(modelMatrix) * normal);
  vSP = (modelMatrix * vec4(transformed, 1.0)).xyz;
  #ifdef USE_INSTANCING
  vWorldN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vSP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
  #endif
}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uSnowK;
uniform vec3 uSunD;
varying float vUp;
varying vec3 vWorldN;
varying vec3 vSP;
float snH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float snN(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(snH(i), snH(i + vec3(1, 0, 0)), f.x), mix(snH(i + vec3(0, 1, 0)), snH(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(snH(i + vec3(0, 0, 1)), snH(i + vec3(1, 0, 1)), f.x), mix(snH(i + vec3(0, 1, 1)), snH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`)
      // a thin blade or leaf is lit the same on both faces (seen from behind it is not a dark underside)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>\n${grass || leaf ? 'if (!gl_FrontFacing) normal = -normal;' : ''}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
${grass ? 'diffuseColor.rgb *= mix(0.45, 1.0, clamp(vUp * 2.0, 0.0, 1.0));' : ''}`)
      // (after the vertex colours, so the snow stays white on a tree coloured by its vertices)
      .replace('#include <color_fragment>', `#include <color_fragment>
if (uSnowK > 0.0) {
  float up = gl_FrontFacing ? vWorldN.y : -vWorldN.y;
  // in clumps and patches, thickest on the flattest tops, the dark needles showing between
  float clump = snN(vSP * 1.4) * 0.65 + snN(vSP * 4.3) * 0.35;
  float sn = smoothstep(0.05, 0.55, up) * uSnowK * smoothstep(0.3, 0.62, clump + up * 0.22);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.94, 0.97), sn);
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
${leaf || grass ? `// light through the leaves when the sun is behind them
{
  vec3 V = normalize(vViewPosition);
  vec3 Ls = normalize((viewMatrix * vec4(uSunD, 0.0)).xyz);
  float back = pow(max(dot(V, Ls), 0.0), 3.0) * step(0.0, uSunD.y);
  totalEmissiveRadiance += diffuseColor.rgb * directionalLights[0].color * back * 0.35;
}` : ''}`);
  };
  mat.customProgramCacheKey = () => `wind${strength}${snow}${leaf}${grass}${palm}`;
}

// a crown of palm fronds: each frond a drooping midrib with leaflets down both sides (vertex colours)
function palmCrown(T, top, r, { fronds = 16, len = 4.8, droop = 1 }) {
  const pos = [], col = [], idx = [];
  const add = (p, c) => { pos.push(p.x, p.y, p.z); col.push(c[0], c[1], c[2]); return pos.length / 3 - 1; };
  for (let f = 0; f < fronds; f++) {
    const az = (f / fronds) * Math.PI * 2 + r() * 0.4;
    const up = 0.9 - r() * 1.1 * droop; // some up, most out and drooping
    const L = len * (0.75 + r() * 0.4);
    const dirH = new T.Vector3(Math.sin(az), 0, Math.cos(az));
    const side = new T.Vector3().crossVectors(dirH, new T.Vector3(0, 1, 0)).normalize();
    const N = 22;
    const green = [0.06 + r() * 0.04, 0.16 + r() * 0.06, 0.03 + r() * 0.02];
    const dead = f % 7 === 3 && droop > 0.8;
    const cl = dead ? [0.3, 0.22, 0.1] : green;
    for (let i = 0; i < N; i++) {
      const k = i / N, k2 = (i + 1) / N;
      const at = (kk) => top.clone().addScaledVector(dirH, kk * L).add(new T.Vector3(0, (up * kk - (0.9 * droop + (dead ? 1.2 : 0)) * kk * kk) * L * 0.7, 0));
      const p1 = at(k), p2 = at(k2);
      const leafL = Math.sin(Math.PI * Math.min(1, k * 1.15)) * 1.05 + 0.08;
      for (const s of [-1, 1]) {
        const tip = p1.clone().addScaledVector(side, s * leafL).add(new T.Vector3(0, -leafL * 0.45, 0)).addScaledVector(dirH, leafL * 0.35);
        const a = add(p1, cl), b = add(p2, cl), c = add(tip, cl.map((v) => v * 0.85));
        idx.push(a, b, c);
      }
    }
  }
  // coconuts or dates under the crown
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// Spanish moss: grey-green strands hanging from the leaf clusters
function hangingMoss(T, ctx, proto, mats, amount, kit) {
  const lp = proto.leaves.attributes.position;
  const r = rng(lp.count);
  const pos = [], idx = [];
  const n = Math.min(260, Math.floor(lp.count / 24 * amount));
  for (let i = 0; i < n; i++) {
    const j = Math.floor(r() * lp.count);
    const x = lp.getX(j), y = lp.getY(j), z = lp.getZ(j);
    const L = (0.8 + r() * 2.2) / proto.unit / 14;
    const w = 0.12 / proto.unit / 14;
    const b = pos.length / 3;
    for (let k = 0; k <= 6; k++) {
      const kk = k / 6, sw = Math.sin(kk * 3 + i) * w * 0.6;
      pos.push(x - w * (1 - kk * 0.7) + sw, y - L * kk, z, x + w * (1 - kk * 0.7) + sw, y - L * kk, z);
    }
    for (let k = 0; k < 6; k++) { const a = b + k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const mat = new T.MeshStandardMaterial({ color: new T.Color(0.42, 0.45, 0.38), side: T.DoubleSide, roughness: 0.95 });
  addWind(T, mat, kit, 0.8, { leaf: true });
  const im = new T.InstancedMesh(g, mat, mats.length);
  mats.forEach((m, i) => im.setMatrixAt(i, m));
  im.castShadow = true; im.computeBoundingSphere();
  ctx.world.add(im);
  return [im];
}
