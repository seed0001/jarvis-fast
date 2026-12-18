// The animals. Each species is made here from its real shape: proportions, markings, how its wings, body and legs
// move. They are drawn many at once (instanced), and moved by what they do: flocks fly as flocks (boids), V
// formations, soaring, birds landing and walking, waders stalking the shallows; dolphins and orcas rolling and
// jumping, whales spouting and showing their flukes, turtles coming up to breathe, fish jumping; herds walking in to
// drink, grazing, crossing. All on the scene's clock: busy at dawn and dusk, night animals at night, rare ones now
// and then. Anything that touches the water makes its own rings in it (ctx.addRing).
import { rng, smooth } from './kit.js';

const TAU = Math.PI * 2;
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ---------------------------------------------------------------- shared shader pieces
const ROT = /* glsl */`
mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
void turn(inout vec3 p, inout vec3 n, vec3 pivot, mat3 R) { p = pivot + R * (p - pivot); n = R * n; }
`;

// Give a material (and its shadow) an animation: glsl is the body of animate(inout vec3 p, inout vec3 n).
function animated(T, mat, uniforms, decl, glsl, key) {
  const hook = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${decl}\n${ROT}\nvoid animate(inout vec3 p, inout vec3 n) {\n${glsl}\n}`);
    // the normal and the position each go through the same animation (the depth pass has no normals)
    sh.vertexShader = sh.vertexShader
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(normal);\n{ vec3 pA = vec3(position); animate(pA, objectNormal); }\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3(tangent.xyz);\n#endif')
      .replace('#include <begin_vertex>', 'vec3 transformed = vec3(position);\n{ vec3 nA = vec3(0.0, 1.0, 0.0); animate(transformed, nA); }\n#ifdef USE_ALPHAHASH\nvPosition = vec3(position);\n#endif');
  };
  mat.onBeforeCompile = hook;
  mat.customProgramCacheKey = () => key;
  const depth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
  depth.onBeforeCompile = hook;
  depth.customProgramCacheKey = () => key + 'd';
  return depth;
}

// ---------------------------------------------------------------- building shapes
// A shape is put together from parts; every vertex carries a colour and which part it belongs to (for animation).
class Shape {
  constructor() { this.p = []; this.n = []; this.c = []; this.part = []; this.side = []; this.idx = []; }
  get count() { return this.p.length / 3; }
  vert(x, y, z, col, part = 0, side = 0) { this.p.push(x, y, z); this.c.push(...col); this.part.push(part); this.side.push(side); return this.count - 1; }
  tri(a, b, c) { this.idx.push(a, b, c); }
  // a body of revolution along +z: rings of radii (rx, ry) at stations z, with offset y, colour by (u around, k along)
  tube(stations, { seg = 14, part = 0, side = 0, color, xOff = 0 }) {
    const base = this.count;
    for (const st of stations) {
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * TAU;
        const x = Math.sin(a) * st.rx + xOff + (st.x ?? 0), y = -Math.cos(a) * st.ry + (st.y ?? 0);
        this.vert(x, y, st.z, color(a, st, x, y), part, side);
      }
    }
    for (let j = 0; j < stations.length - 1; j++) for (let i = 0; i < seg; i++) {
      const a = base + j * (seg + 1) + i, b = a + 1, c = a + seg + 1, d = c + 1;
      this.tri(a, c, b); this.tri(b, c, d);
    }
  }
  // a limb along a list of points with radii (for legs, necks, tails)
  limb(points, radii, { seg = 8, part = 0, side = 0, color }) {
    const base = this.count;
    for (let j = 0; j < points.length; j++) {
      const p = points[j], q = points[Math.min(j + 1, points.length - 1)], o = points[Math.max(j - 1, 0)];
      const d = [q[0] - o[0], q[1] - o[1], q[2] - o[2]]; const L = Math.hypot(...d) || 1; d[0] /= L; d[1] /= L; d[2] /= L;
      let u = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      let a1 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]]; const l1 = Math.hypot(...a1); a1 = a1.map((v) => v / l1);
      const a2 = [d[1] * a1[2] - d[2] * a1[1], d[2] * a1[0] - d[0] * a1[2], d[0] * a1[1] - d[1] * a1[0]];
      for (let i = 0; i <= seg; i++) {
        const ang = (i / seg) * TAU, cs = Math.cos(ang), sn = Math.sin(ang);
        const r = radii[j];
        this.vert(p[0] + (a1[0] * cs + a2[0] * sn) * r, p[1] + (a1[1] * cs + a2[1] * sn) * r, p[2] + (a1[2] * cs + a2[2] * sn) * r, color(j / (points.length - 1), ang), part, side);
      }
    }
    for (let j = 0; j < points.length - 1; j++) for (let i = 0; i < seg; i++) {
      const a = base + j * (seg + 1) + i, b = a + 1, c = a + seg + 1, d = c + 1;
      this.tri(a, c, b); this.tri(b, c, d);
    }
  }
  // a flat piece (wing, fin, ear): a polygon fan in a plane, given as outline points, both sides
  flat(outline, col, part, side) {
    const base = this.count;
    for (const q of outline) this.vert(q[0], q[1], q[2], typeof col === 'function' ? col(q) : col, part, side);
    for (let i = 1; i < outline.length - 1; i++) { this.tri(base, base + i, base + i + 1); this.tri(base, base + i + 1, base + i); }
  }
  geometry(T) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aPart', new T.Float32BufferAttribute(this.part, 1));
    g.setAttribute('aSide', new T.Float32BufferAttribute(this.side, 1));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}
const hex = (h) => { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255) ** 2.2); };

// ---------------------------------------------------------------- birds
// Shape: length L (bill to tail), span, body colours (back, belly), wing colours (upper, tip), head, bill, legs.
export const BIRDS = {
  gull: { L: 0.62, span: 1.42, body: '#f2f2f0', belly: '#fbfbfa', wing: '#a9b0b6', tip: '#1d1d1f', head: '#f6f6f4', bill: '#e8c33a', neck: 0.1, hz: 2.6, glide: 0.55, legs: '#d9a35a' },
  dove: { L: 0.33, span: 0.56, body: '#f4f3ef', belly: '#fbfaf7', wing: '#efeee9', tip: '#e5e3dc', head: '#f7f6f2', bill: '#d9a0a0', neck: 0.06, hz: 7.5, glide: 0.2, legs: '#c96a6a' },
  crane: { L: 1.2, span: 2.1, body: '#8e9196', belly: '#a2a5aa', wing: '#86898e', tip: '#2b2b2d', head: '#2a2a2c', crown: '#b8242a', bill: '#3b3b38', neck: 0.55, legsBack: 0.75, hz: 1.4, glide: 0.25, legs: '#2b2b2b', cheek: '#e8e8e6' },
  redcrowned: { L: 1.4, span: 2.4, body: '#f4f4f2', belly: '#fafaf8', wing: '#f2f2f0', tip: '#f2f2f0', secondary: '#151515', head: '#151515', crown: '#c4161c', bill: '#6c7055', neck: 0.6, legsBack: 0.8, hz: 1.3, glide: 0.25, legs: '#1d1d1d', cheek: '#f8f8f8' },
  pelican: { L: 1.35, span: 2.4, body: '#7d7468', belly: '#8d8478', wing: '#6f675d', tip: '#2b2825', head: '#e9e4d4', bill: '#9a7b52', billL: 0.34, neck: 0.25, hz: 1.3, glide: 0.8, legs: '#3c3a36' },
  egret: { L: 0.95, span: 1.45, body: '#fafaf8', belly: '#fbfbf9', wing: '#f7f7f5', tip: '#f7f7f5', head: '#fafaf8', bill: '#e2b62c', neck: 0.45, sneck: true, legsBack: 0.55, hz: 2.4, glide: 0.2, legs: '#1c1c1c' },
  heron: { L: 1.0, span: 1.85, body: '#7e8a99', belly: '#c3c8cd', wing: '#6c7888', tip: '#26292e', head: '#e6e8ea', crown: '#1f2228', bill: '#d0a640', neck: 0.5, sneck: true, legsBack: 0.65, hz: 2.0, glide: 0.25, legs: '#5a5a3c' },
  eagle: { L: 0.85, span: 2.05, body: '#3d2a1c', belly: '#4a3322', wing: '#3a281b', tip: '#2a1d14', head: '#f1efe9', bill: '#e3b330', neck: 0.08, hz: 1.8, glide: 0.92, fingers: true, tail: '#f1efe9', legs: '#e3b330' },
  seaeagle: { L: 0.9, span: 2.3, body: '#5b4632', belly: '#5f4935', wing: '#4d3b2a', tip: '#2b2117', head: '#cdbf9d', bill: '#e6c34a', neck: 0.08, hz: 1.6, glide: 0.92, fingers: true, tail: '#f1efe9', legs: '#e6c34a' },
  osprey: { L: 0.6, span: 1.6, body: '#3b2f27', belly: '#f3f1ec', wing: '#3d3129', tip: '#231c17', head: '#f3f1ec', bill: '#1f1f1f', neck: 0.06, hz: 2.4, glide: 0.75, fingers: true, legs: '#c9c3b8' },
  vulture: { L: 0.95, span: 2.4, body: '#4a3d33', belly: '#5a4c40', wing: '#463a30', tip: '#1e1915', head: '#6a5a52', bill: '#3a3a3a', neck: 0.12, hz: 1.3, glide: 0.97, fingers: true, legs: '#6a5a52' },
  hawk: { L: 0.52, span: 1.2, body: '#7a5638', belly: '#e7dccb', wing: '#6d4d33', tip: '#3a2a1c', head: '#7a5638', bill: '#2a2a2a', neck: 0.05, hz: 3.0, glide: 0.8, fingers: true, tail: '#a0482a', legs: '#e3b330' },
  goose: { L: 0.85, span: 1.6, body: '#7a6f62', belly: '#d9d2c4', wing: '#6c6256', tip: '#3a342e', head: '#1a1a1a', cheek: '#f4f2ee', bill: '#1a1a1a', neck: 0.35, hz: 3.4, glide: 0.1, legs: '#1a1a1a' },
  duck: { L: 0.55, span: 0.9, body: '#7f7468', belly: '#b9b2a6', wing: '#6d655c', tip: '#4a453f', head: '#1c5a3c', bill: '#e3c13a', neck: 0.12, hz: 6.0, glide: 0.05, legs: '#e38a2a' },
  eider: { L: 0.62, span: 1.0, body: '#f2f0e8', belly: '#1c1c1c', wing: '#1c1c1c', tip: '#1c1c1c', head: '#f2f0e8', crown: '#1c1c1c', bill: '#a9b18a', neck: 0.1, hz: 5.5, glide: 0.05, legs: '#5a6a3c' },
  frigate: { L: 1.0, span: 2.2, body: '#141414', belly: '#1a1a1a', wing: '#121212', tip: '#0c0c0c', head: '#141414', bill: '#555555', neck: 0.06, hz: 1.2, glide: 0.97, forkTail: true, legs: '#2a2a2a' },
  gannet: { L: 0.95, span: 1.75, body: '#f7f7f5', belly: '#fbfbf9', wing: '#f5f5f3', tip: '#111111', head: '#f0d98a', bill: '#9ca0a6', neck: 0.12, hz: 2.6, glide: 0.5, legs: '#3a3a3a' },
  puffin: { L: 0.3, span: 0.55, body: '#151515', belly: '#f6f6f4', wing: '#151515', tip: '#151515', head: '#151515', cheek: '#f1f1ee', bill: '#e2531f', billL: 0.05, neck: 0.04, hz: 9.0, glide: 0.0, legs: '#e2531f' },
  macaw: { L: 0.85, span: 1.1, body: '#c8161b', belly: '#c8161b', wing: '#1c4fb8', tip: '#1a3a8a', secondary: '#e8c21a', head: '#c8161b', bill: '#e9e3d4', neck: 0.06, hz: 4.5, glide: 0.2, longTail: 0.45, tail: '#c8161b', legs: '#3a3a3a' },
  toucan: { L: 0.55, span: 0.55, body: '#101010', belly: '#f1d23a', wing: '#101010', tip: '#101010', head: '#101010', cheek: '#f4e36c', bill: '#f08a1c', billL: 0.18, neck: 0.04, hz: 6.0, glide: 0.35, legs: '#3a6ab0' },
  loon: { L: 0.8, span: 1.3, body: '#141414', belly: '#f2f2f0', wing: '#151515', tip: '#151515', head: '#0d1a14', bill: '#141414', neck: 0.15, hz: 5.0, glide: 0.0, legs: '#202020' },
  owl: { L: 0.5, span: 1.3, body: '#7b6347', belly: '#b49a76', wing: '#6f583f', tip: '#4a3a29', head: '#7b6347', bill: '#3a3a3a', neck: 0.02, hz: 2.4, glide: 0.6, round: true, legs: '#7b6347' },
  raven: { L: 0.63, span: 1.25, body: '#0d0d10', belly: '#131317', wing: '#0b0b0e', tip: '#08080a', head: '#0d0d10', bill: '#111', neck: 0.08, hz: 3.0, glide: 0.5, fingers: true, legs: '#111' },
  swallow: { L: 0.17, span: 0.33, body: '#1b2a4a', belly: '#e9dcc6', wing: '#18233d', tip: '#131b30', head: '#a0442a', bill: '#111', neck: 0.02, hz: 12, glide: 0.4, forkTail: true, legs: '#222' },
  starling: { L: 0.21, span: 0.38, body: '#1a1a20', belly: '#24242c', wing: '#18181e', tip: '#141418', head: '#1a1a20', bill: '#d9c23a', neck: 0.02, hz: 11, glide: 0.25, legs: '#a5584a' },
  sparrow: { L: 0.15, span: 0.24, body: '#8a6a4a', belly: '#d8ccb8', wing: '#7a5a3c', tip: '#4a3a29', head: '#6a6a6a', bill: '#2a2a2a', neck: 0.02, hz: 14, glide: 0.1, legs: '#a07a5a' },
  bat: { L: 0.12, span: 0.32, body: '#2a2220', belly: '#3a302c', wing: '#1e1816', tip: '#1e1816', head: '#2a2220', bill: '#2a2220', neck: 0.01, hz: 11, glide: 0.0, membrane: true, legs: '#2a2220' },
  kingfisher: { L: 0.32, span: 0.5, body: '#3d6a9a', belly: '#d9d2c8', wing: '#3a6290', tip: '#2a4a70', head: '#3d6a9a', bill: '#111', billL: 0.07, neck: 0.03, hz: 10, glide: 0.1, legs: '#333' },
  hummingbird: { L: 0.09, span: 0.11, body: '#2c7a3a', belly: '#d8d8d0', wing: '#3a3a3a', tip: '#3a3a3a', head: '#2c7a3a', bill: '#111', billL: 0.025, neck: 0.01, hz: 50, glide: 0.0, legs: '#222' },
};

function buildBird(T, s) {
  const S = new Shape();
  const L = s.L, span = s.span;
  const back = hex(s.body), belly = hex(s.belly), wing = hex(s.wing), tip = hex(s.tip), head = hex(s.head), bill = hex(s.bill);
  const crown = s.crown ? hex(s.crown) : head, cheek = s.cheek ? hex(s.cheek) : head, sec = s.secondary ? hex(s.secondary) : wing;
  const tailC = s.tail ? hex(s.tail) : back, legC = hex(s.legs ?? '#333');
  const bw = L * (s.round ? 0.16 : 0.12);
  // body: tail at -z, chest toward +z
  const bodyLen = L * (0.62 - (s.neck > 0.3 ? 0.18 : 0));
  const stations = [];
  for (let i = 0; i <= 10; i++) {
    const k = i / 10, z = -bodyLen * 0.55 + k * bodyLen;
    const r = Math.sin(Math.PI * Math.pow(k, 0.8)) * bw + 0.004;
    stations.push({ z, rx: r, ry: r * 0.95 });
  }
  S.tube(stations, { part: 0, color: (a) => (Math.cos(a) > 0.1 ? belly : back) });
  // tail
  const tz = -bodyLen * 0.55, tl = L * (s.longTail ?? 0.22), tw = bw * (s.forkTail ? 1.6 : 1.3);
  const tailOutline = s.forkTail
    ? [[0, 0, tz + 0.02 * L], [tw, 0, tz - tl * 1.2], [tw * 0.3, 0, tz - tl * 0.55], [0, 0, tz - tl * 0.5], [-tw * 0.3, 0, tz - tl * 0.55], [-tw, 0, tz - tl * 1.2]]
    : [[0, 0, tz + 0.02 * L], [tw, 0, tz - tl], [0, 0, tz - tl * 1.1], [-tw, 0, tz - tl]];
  S.flat(tailOutline, tailC, 0, 0);
  // neck and head (necked birds fly with the neck straight out; herons and egrets fold it into an S)
  const nz = bodyLen * 0.45;
  const nl = L * s.neck;
  const neckPts = s.sneck
    ? [[0, 0, nz], [0, 0.04 * L, nz + nl * 0.25], [0, 0.02 * L, nz + nl * 0.15], [0, 0.03 * L, nz + nl * 0.35]]
    : [[0, 0, nz], [0, 0.01 * L, nz + nl * 0.5], [0, 0.015 * L, nz + nl]];
  S.limb(neckPts, neckPts.map((_, i) => bw * (0.55 - i * 0.07)), { part: 4, color: () => head });
  const hp = neckPts[neckPts.length - 1];
  const hr = bw * (s.round ? 0.95 : 0.62);
  const hz0 = hp[2];
  const headSt = [];
  for (let i = 0; i <= 6; i++) { const k = i / 6, r = Math.sin(Math.PI * k) * hr + 0.002; headSt.push({ z: hz0 - hr * 0.6 + k * hr * 1.9, rx: r * 0.85, ry: r, y: hp[1] }); }
  S.tube(headSt, { part: 4, color: (a, st) => (Math.cos(a) < -0.4 ? crown : Math.abs(Math.sin(a)) > 0.6 && st.z > hz0 ? cheek : head) });
  const bl = L * (s.billL ?? (s.neck > 0.3 ? 0.13 : 0.07));
  S.limb([[0, hp[1], hz0 + hr * 1.2], [0, hp[1] - bl * 0.06, hz0 + hr * 1.2 + bl]], [hr * 0.34, hr * 0.05], { part: 4, seg: 6, color: () => bill });
  // legs: trailing behind in flight for the long-legged birds; tucked for the others (part 3)
  const lb = s.legsBack ?? 0.18;
  for (const sd of [-1, 1]) S.limb([[sd * bw * 0.35, -bw * 0.5, -bodyLen * 0.1], [sd * bw * 0.3, -bw * 0.65, -bodyLen * 0.1 - L * lb * 0.55], [sd * bw * 0.3, -bw * 0.7, -bodyLen * 0.1 - L * lb]], [bw * 0.12, bw * 0.07, bw * 0.05], { part: 3, side: sd, seg: 5, color: () => legC });
  // wings: an inner part (shoulder to wrist, part 1) and an outer hand (part 2), each side
  const half = span / 2;
  const chord = L * (s.fingers ? 0.42 : s.membrane ? 0.4 : 0.34);
  for (const sd of [-1, 1]) {
    const sx = sd * bw * 0.8, wx = sd * half * 0.45;
    const lead = nz * 0.35;
    S.flat([[sx, bw * 0.3, lead], [wx, bw * 0.1, lead - chord * 0.1], [wx, bw * 0.05, lead - chord * 1.05], [sx, bw * 0.2, lead - chord * 1.15]], (q) => (Math.abs(q[2] - lead) > chord * 0.6 ? sec : wing), 1, sd);
    const tx = sd * half;
    const out = s.fingers
      ? [[wx, bw * 0.1, lead - chord * 0.1], [tx * 0.82, 0, lead - chord * 0.18], [tx, 0, lead - chord * 0.38], [tx * 0.96, 0, lead - chord * 0.52], [tx, 0, lead - chord * 0.62], [tx * 0.93, 0, lead - chord * 0.8], [tx * 0.88, 0, lead - chord * 0.95], [wx, bw * 0.05, lead - chord * 1.05]]
      : [[wx, bw * 0.1, lead - chord * 0.1], [tx, 0, lead - chord * 0.55], [tx * 0.95, 0, lead - chord * 0.7], [wx, bw * 0.05, lead - chord * 1.05]];
    S.flat(out, (q) => (Math.abs(q[0]) > half * 0.72 ? tip : wing), 2, sd);
  }
  const g = S.geometry(T);
  g.userData = { half, bw, bodyLen };
  return g;
}

function birdMaterial(T, kit, spec) {
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: T.DoubleSide });
  const half = spec.span / 2, bw = spec.L * 0.12;
  const depth = animated(T, mat, {}, `
attribute float aPart; attribute float aSide; attribute vec4 iA; attribute vec4 iB;`, `
  // iA: flap phase, flap amount, fold (0 open, 1 folded at rest), legs down (0..1); iB.x: neck down (feeding)
  float ph = iA.x, amp = iA.y, fold = iA.z;
  float s = aSide;
  float a1 = amp * sin(ph) + 0.08 * (1.0 - fold);       // upstroke and downstroke at the shoulder, a little dihedral
  float a2 = a1 * 0.5 + amp * 0.55 * sin(ph - 0.9);    // the hand lags the arm
  vec3 sh = vec3(s * ${(bw * 0.8).toFixed(4)}, 0.0, 0.0), wr = vec3(s * ${(half * 0.45).toFixed(4)}, 0.0, 0.0);
  if (aPart == 2.0) turn(p, n, wr, rotZ(s * a2));
  if (aPart >= 1.0 && aPart <= 2.0) {
    turn(p, n, sh, rotZ(s * a1));
    // folded: the wing laid back along the body
    if (fold > 0.0) {
      vec3 q = p;
      float d = abs(q.x) - ${(bw * 0.8).toFixed(4)};
      vec3 f = vec3(s * (${(bw * 0.9).toFixed(4)} + d * 0.08), q.y + 0.02 * d, q.z - d * 0.85);
      p = mix(p, f, fold);
      n = normalize(mix(n, vec3(s, 0.6, 0.0), fold));
    }
  }
  if (aPart == 3.0) {
    // legs: trailing in flight (rest pose), straight down when standing
    vec3 hip = vec3(s * ${(bw * 0.35).toFixed(4)}, ${(-bw * 0.5).toFixed(4)}, 0.0);
    turn(p, n, hip, rotX(-iA.w * 1.45));
  }
  if (aPart == 4.0 && iB.x != 0.0) {
    // head down to feed or drink, or up to look round
    turn(p, n, vec3(0.0, 0.0, ${(spec.L * 0.2).toFixed(4)}), rotX(iB.x));
  }`, `bird-${spec.L}-${spec.span}`);
  return { mat, depth };
}

// ---------------------------------------------------------------- swimmers: fish, dolphins, whales, rays, turtles
export const SWIMMERS = {
  dolphin: { L: 2.5, r: 0.21, body: '#5a6470', belly: '#d9dcde', flukes: 'h', dorsal: 0.3, beak: 0.16, flipper: 0.32, wave: 'v' },
  orca: { L: 7.0, r: 0.7, body: '#0c0c0e', belly: '#f2f2f0', patch: true, flukes: 'h', dorsal: 1.6, beak: 0.0, flipper: 0.9, wave: 'v' },
  humpback: { L: 14.0, r: 1.45, body: '#2b2f35', belly: '#d8d8d4', flukes: 'h', dorsal: 0.3, beak: 0.0, flipper: 4.2, wave: 'v', whiteFlippers: true },
  turtle: { L: 1.0, r: 0.3, body: '#5a4a32', belly: '#c9b98a', shell: '#4a3a22', turtle: true },
  shark: { L: 1.6, r: 0.15, body: '#8a8e88', belly: '#e9e9e4', flukes: 'v', dorsal: 0.22, tipBlack: true, wave: 'h' },
  ray: { L: 1.6, r: 0.08, body: '#2c3038', belly: '#f0f0ec', ray: 2.6, spots: true },
  manta: { L: 2.0, r: 0.1, body: '#181a1e', belly: '#ecece8', ray: 4.0, manta: true },
  koi: { L: 0.6, r: 0.08, body: '#e8662a', belly: '#f4f2ea', flukes: 'v', dorsal: 0.08, wave: 'h', koi: true },
  fish: { L: 0.35, r: 0.045, body: '#6a7a86', belly: '#e8ebe6', flukes: 'v', dorsal: 0.04, wave: 'h' },
  trout: { L: 0.45, r: 0.055, body: '#5a6a4a', belly: '#e9dcc4', flukes: 'v', dorsal: 0.05, wave: 'h', spots: true },
  flyingfish: { L: 0.3, r: 0.035, body: '#3a5a8a', belly: '#e2e6ea', flukes: 'v', dorsal: 0.03, wave: 'h', wings: 0.28 },
  gator: { L: 3.2, r: 0.32, body: '#2b2f22', belly: '#c9c49a', gator: true, wave: 'h' },
  otter: { L: 1.1, r: 0.12, body: '#4a3626', belly: '#7a644c', wave: 'v', otter: true },
  seal: { L: 1.8, r: 0.32, body: '#6a6660', belly: '#9a958a', wave: 'v', seal: true },
  frog: { L: 0.09, r: 0.03, body: '#3a6a2a', belly: '#d8d8a8', frog: true },
};

function buildSwimmer(T, s) {
  const S = new Shape();
  const L = s.L, R = s.r;
  const top = hex(s.body), bot = hex(s.belly);
  const col = (a, st, x, y) => {
    let c = Math.cos(a) > -0.15 ? bot : top; // dark back, light belly
    if (s.patch && st.k > 0.7 && st.k < 0.86 && Math.abs(Math.sin(a)) > 0.55 && Math.cos(a) < 0.2) c = bot; // the orca's eye patch
    if (s.patch && st.k > 0.32 && st.k < 0.5 && Math.cos(a) > -0.55 && Math.sin(a) > 0.3) c = bot; // and flank sweep
    if (s.koi) { const v = Math.sin(st.z * 23.0 + a * 2.0) + Math.sin(st.z * 9.0 - a * 3.0); c = v > 0.6 ? hex('#f6f4ee') : v < -0.9 ? hex('#151515') : top; }
    if (s.spots && Math.cos(a) < 0) { const v = Math.sin(st.z * 61) * Math.sin(a * 9); if (v > 0.7) c = c.map((q) => q * 0.4); }
    if (s.gator && Math.cos(a) < -0.5) { const v = Math.sin(st.z * 18) > 0.4; if (v) c = c.map((q) => q * 0.7); }
    return c;
  };
  if (s.turtle) {
    // shell dome, head, four flippers
    const st = [];
    for (let i = 0; i <= 10; i++) { const k = i / 10, z = -L * 0.45 + k * L * 0.8, r = Math.sin(Math.PI * k) * R * 1.3 + 0.01; st.push({ z, rx: r, ry: r * 0.45, k, y: 0 }); }
    S.tube(st, { part: 0, color: (a) => (Math.cos(a) < 0 ? hex(s.shell) : bot) });
    S.limb([[0, 0, L * 0.33], [0, 0.02, L * 0.5]], [R * 0.25, R * 0.2], { part: 4, color: () => top });
    for (const sd of [-1, 1]) {
      S.flat([[sd * R * 0.9, 0, L * 0.18], [sd * R * 2.6, -0.02, L * 0.02], [sd * R * 2.4, -0.02, -L * 0.06], [sd * R * 0.9, 0, L * 0.08]], top, 1, sd);
      S.flat([[sd * R * 0.8, 0, -L * 0.3], [sd * R * 1.5, -0.02, -L * 0.42], [sd * R * 1.2, -0.02, -L * 0.48], [sd * R * 0.6, 0, -L * 0.4]], top, 2, sd);
    }
  } else if (s.ray) {
    // a flat diamond of wings with a long thin tail; manta with cephalic fins
    const W = s.ray;
    const rows = 9;
    const base = S.count;
    for (let j = 0; j <= rows; j++) {
      const z = L * (0.5 - j / rows);
      const k = j / rows;
      const halfW = W / 2 * Math.sin(Math.PI * Math.pow(k, 0.7));
      for (let i = 0; i <= 10; i++) { const u = i / 10 * 2 - 1; S.vert(u * halfW, 0.05 * L * (1 - Math.abs(u)) * Math.sin(Math.PI * k), z, s.spots && Math.sin(u * 17) * Math.sin(z * 13) > 0.75 ? hex('#e8e8e0') : top, 1, u < 0 ? -1 : 1); }
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < 10; i++) { const a = base + j * 11 + i, b = a + 1, c = a + 11, d = c + 1; S.tri(a, c, b); S.tri(b, c, d); S.tri(a, b, c); S.tri(b, d, c); }
    S.limb([[0, 0, -L * 0.5], [0, 0, -L * (s.manta ? 0.9 : 1.6)]], [L * 0.02, L * 0.004], { part: 3, seg: 4, color: () => top });
    if (s.manta) for (const sd of [-1, 1]) S.flat([[sd * L * 0.12, 0, L * 0.5], [sd * L * 0.2, 0, L * 0.72], [sd * L * 0.08, 0, L * 0.68]], top, 0, sd);
  } else if (s.frog) {
    const st = [];
    for (let i = 0; i <= 8; i++) { const k = i / 8, z = -L * 0.5 + k * L, r = Math.sin(Math.PI * Math.pow(k, 0.7)) * R + 0.002; st.push({ z, rx: r * 1.1, ry: r * 0.7, k, y: 0 }); }
    S.tube(st, { part: 0, color: (a) => (Math.cos(a) > 0.2 ? bot : top) });
    for (const sd of [-1, 1]) {
      S.limb([[sd * R * 0.8, -R * 0.2, -L * 0.3], [sd * R * 2.2, -R * 0.3, -L * 0.15], [sd * R * 1.6, -R * 0.6, -L * 0.55]], [R * 0.35, R * 0.25, R * 0.15], { part: 3, side: sd, seg: 5, color: () => top });
      S.limb([[sd * R * 0.7, -R * 0.3, L * 0.25], [sd * R * 1.2, -R * 0.7, L * 0.35]], [R * 0.2, R * 0.12], { part: 3, side: sd, seg: 5, color: () => top });
      S.limb([[sd * R * 0.45, R * 0.55, L * 0.3], [sd * R * 0.45, R * 0.62, L * 0.33]], [R * 0.22, R * 0.2], { part: 0, seg: 6, color: () => hex('#c9a43a') });
    }
  } else {
    // fish, dolphins, whales, sharks, otters, seals, gators: a streamlined body along z
    const st = [];
    const n = 16;
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      const z = -L * 0.5 + k * L;
      let r;
      if (s.gator) r = (k < 0.35 ? 0.25 + k * 1.7 : k < 0.82 ? 0.85 : 0.85 - (k - 0.82) * 3.6) * R;
      else if (s.otter || s.seal) r = Math.pow(Math.sin(Math.PI * Math.pow(k, 0.75)), 0.7) * R;
      else r = Math.pow(Math.sin(Math.PI * Math.pow(k, 0.62)), 0.85) * R;
      r = Math.max(r, R * 0.06);
      st.push({ z, rx: r * (s.gator ? 1.25 : s.wave === 'h' ? 0.72 : 1), ry: r * (s.gator ? 0.55 : 1), k, y: 0 });
    }
    if (s.beak) for (let i = 0; i < 3; i++) { const k = i / 3; st.push({ z: L * 0.5 + k * L * s.beak * 0.5, rx: R * (0.3 - k * 0.15), ry: R * (0.25 - k * 0.12), k: 1, y: -R * 0.25 }); }
    S.tube(st, { part: 0, seg: 16, color: col });
    // tail: horizontal flukes (mammals) or a vertical fin (fish, sharks)
    const tz = -L * 0.5;
    if (s.flukes === 'h') { const fw = L * 0.16; S.flat([[0, 0, tz + L * 0.04], [fw, 0, tz - L * 0.06], [fw * 0.9, 0, tz - L * 0.1], [0, 0, tz - L * 0.04], [-fw * 0.9, 0, tz - L * 0.1], [-fw, 0, tz - L * 0.06]], s.whiteFlippers ? top : top, 3, 0); }
    else if (s.flukes === 'v') { const fh = L * 0.15; S.flat([[0, 0, tz + L * 0.05], [0, fh, tz - L * 0.1], [0, 0, tz - L * 0.02], [0, -fh * 0.9, tz - L * 0.1]], s.koi ? hex('#f0a060') : top, 3, 0); }
    else if (s.gator || s.otter) S.limb([[0, 0, tz + L * 0.05], [0, 0, tz - L * (s.gator ? 0.45 : 0.3)]], [R * (s.gator ? 0.45 : 0.3), R * 0.04], { part: 3, seg: 8, color: () => top });
    if (s.dorsal) { const dz = s.patch ? L * 0.0 : -L * 0.02; S.flat([[0, R * 0.85, dz + L * 0.12], [0, R * 0.85 + s.dorsal, dz - L * 0.04], [0, R * 0.8, dz - L * 0.1]], s.tipBlack ? hex('#202020') : top, 0, 0); }
    if (s.flipper) for (const sd of [-1, 1]) S.flat([[sd * R * 0.8, -R * 0.4, L * 0.22], [sd * (R * 0.8 + s.flipper), -R * 0.8, L * 0.12], [sd * (R * 0.8 + s.flipper * 0.8), -R * 0.8, L * 0.05], [sd * R * 0.8, -R * 0.4, L * 0.14]], s.whiteFlippers ? hex('#e8e8e4') : top, 1, sd);
    if (s.wings) for (const sd of [-1, 1]) S.flat([[sd * R * 0.6, R * 0.2, L * 0.15], [sd * s.wings, R * 0.3, L * 0.02], [sd * s.wings * 0.9, R * 0.3, -L * 0.12], [sd * R * 0.6, R * 0.2, -L * 0.05]], hex('#9ab0c8'), 1, sd);
    if (s.gator || s.otter || s.seal) for (const sd of [-1, 1]) for (const zz of [0.28, -0.12]) S.limb([[sd * R * 0.9, -R * 0.2, L * zz], [sd * R * 1.5, -R * 0.6, L * zz + 0.05]], [R * 0.22, R * 0.15], { part: 1, side: sd, seg: 5, color: () => top });
    if (s.gator) for (const sd of [-1, 1]) S.limb([[sd * R * 0.35, R * 0.4, L * 0.38], [sd * R * 0.35, R * 0.5, L * 0.4]], [R * 0.16, R * 0.14], { part: 0, seg: 6, color: () => hex('#a8a040') });
  }
  return S.geometry(T);
}

function swimMaterial(T, spec) {
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: spec.turtle ? 0.6 : 0.35, side: T.DoubleSide });
  const L = spec.L;
  const depth = animated(T, mat, {}, 'attribute float aPart; attribute float aSide; attribute vec4 iA;', `
  // iA: swim phase, amount, pitch of the whole body (arcing), flipper/wing beat
  float ph = iA.x, amp = iA.y;
  float k = clamp((${(L * 0.5).toFixed(4)} - p.z) / ${L.toFixed(4)}, 0.0, 1.0); // 0 at the nose, 1 at the tail
  float wave = sin(ph - k * 4.2) * amp * k * k * ${(L * 0.22).toFixed(4)};
  ${spec.wave === 'v' ? 'p.y += wave; n = normalize(n + vec3(0.0, 0.0, cos(ph - k * 4.2) * amp * k * 0.6));' : spec.wave === 'h' ? 'p.x += wave; n = normalize(n + vec3(0.0, 0.0, cos(ph - k * 4.2) * amp * k * 0.6));' : ''}
  ${spec.ray ? 'float u = abs(p.x) / ' + (spec.ray / 2).toFixed(4) + '; p.y += sin(ph - u * 2.5 + p.z * 1.5) * amp * u * u * ' + (spec.ray * 0.18).toFixed(4) + ';' : ''}
  ${spec.turtle ? 'if (aPart == 1.0) turn(p, n, vec3(aSide * ' + (spec.r * 0.9).toFixed(4) + ', 0.0, ' + (L * 0.13).toFixed(4) + '), rotZ(aSide * sin(iA.w) * 0.7)); if (aPart == 2.0) turn(p, n, vec3(aSide * ' + (spec.r * 0.7).toFixed(4) + ', 0.0, ' + (-L * 0.36).toFixed(4) + '), rotY(aSide * sin(iA.w + 1.0) * 0.4));' : ''}
  ${spec.flipper ? 'if (aPart == 1.0) turn(p, n, vec3(aSide * ' + (spec.r * 0.8).toFixed(4) + ', 0.0, ' + (L * 0.18).toFixed(4) + '), rotZ(aSide * sin(iA.w) * 0.25));' : ''}
  ${spec.frog ? 'if (aPart == 3.0) turn(p, n, vec3(aSide * ' + (spec.r * 0.8).toFixed(4) + ', 0.0, ' + (-L * 0.3).toFixed(4) + '), rotX(-iA.w * 1.2));' : ''}
  // the whole body pitched (rising out of the water, diving)
  turn(p, n, vec3(0.0), rotX(-iA.z));`, `swim-${Object.keys(spec).join('')}-${L}`);
  return { mat, depth };
}

// ---------------------------------------------------------------- four-legged animals
// Body sizes in metres: shoulder height H, body length B, neck length N (and its angle up), head length, leg thickness.
export const BEASTS = {
  elephant: { H: 3.1, B: 3.4, girth: 0.95, N: 0.5, neckUp: 0.3, head: 1.0, leg: 0.32, color: '#6e6a66', belly: '#68645f', trunk: 1.9, ears: 1.4, tusks: 0.9, tail: 1.1, gait: 0.55, wrinkle: true },
  giraffe: { H: 3.2, B: 2.2, girth: 0.55, N: 2.2, neckUp: 1.05, head: 0.6, leg: 0.12, color: '#c9893a', belly: '#e9d2a6', pattern: 'giraffe', tail: 0.9, ossicones: true, gait: 0.6 },
  zebra: { H: 1.35, B: 1.9, girth: 0.5, N: 0.75, neckUp: 0.75, head: 0.55, leg: 0.08, color: '#f1efe8', belly: '#f1efe8', pattern: 'zebra', mane: true, tail: 0.5, gait: 1.0 },
  wildebeest: { H: 1.35, B: 2.0, girth: 0.55, N: 0.6, neckUp: 0.55, head: 0.6, leg: 0.08, color: '#4a4640', belly: '#58534b', horns: 'cow', mane: true, beard: true, tail: 0.6, gait: 1.0 },
  impala: { H: 0.9, B: 1.3, girth: 0.32, N: 0.5, neckUp: 0.8, head: 0.32, leg: 0.045, color: '#b27a42', belly: '#f4efe6', horns: 'lyre', tail: 0.25, gait: 1.4 },
  gazelle: { H: 0.75, B: 1.1, girth: 0.28, N: 0.42, neckUp: 0.8, head: 0.28, leg: 0.04, color: '#c99a5a', belly: '#f4efe6', stripe: true, horns: 'straight', tail: 0.2, gait: 1.5 },
  warthog: { H: 0.75, B: 1.3, girth: 0.4, N: 0.2, neckUp: 0.1, head: 0.5, leg: 0.06, color: '#5a504a', belly: '#5a504a', tusks: 0.2, mane: true, tail: 0.4, tailUp: true, gait: 1.6 },
  lion: { H: 1.15, B: 1.9, girth: 0.5, N: 0.35, neckUp: 0.35, head: 0.5, leg: 0.1, color: '#c08a4a', belly: '#d9b07a', mane: 'lion', tail: 0.9, tuft: true, gait: 0.9 },
  lioness: { H: 1.0, B: 1.7, girth: 0.42, N: 0.35, neckUp: 0.35, head: 0.42, leg: 0.09, color: '#c4904e', belly: '#e0bf8e', tail: 0.85, tuft: true, gait: 0.95 },
  hyena: { H: 0.85, B: 1.3, girth: 0.4, N: 0.35, neckUp: 0.5, head: 0.4, leg: 0.07, color: '#9a8466', belly: '#a89478', pattern: 'spots', tail: 0.35, slope: 0.15, gait: 1.2 },
  buffalo: { H: 1.6, B: 2.6, girth: 0.75, N: 0.4, neckUp: 0.2, head: 0.6, leg: 0.12, color: '#1e1c1a', belly: '#252220', horns: 'buffalo', tail: 0.7, gait: 0.85 },
  camel: { H: 2.0, B: 2.4, girth: 0.6, N: 1.3, neckUp: 0.4, head: 0.55, leg: 0.1, color: '#b89262', belly: '#c9a676', hump: 0.6, tail: 0.5, gait: 0.75, neckDip: true },
  fennec: { H: 0.2, B: 0.38, girth: 0.11, N: 0.1, neckUp: 0.5, head: 0.14, leg: 0.02, color: '#e3c79a', belly: '#f3ead8', ears: 0.13, earsUp: true, tail: 0.25, bushy: true, gait: 2.6 },
  elk: { H: 1.5, B: 2.2, girth: 0.6, N: 0.75, neckUp: 0.6, head: 0.6, leg: 0.09, color: '#7a5a3a', belly: '#4a3626', neckCol: '#4a3626', rump: '#d8c49a', antlers: 'elk', tail: 0.12, gait: 1.0 },
  reddeer: { H: 1.25, B: 1.9, girth: 0.5, N: 0.65, neckUp: 0.6, head: 0.5, leg: 0.07, color: '#8a5a36', belly: '#a07850', neckCol: '#6a4a30', rump: '#d8c49a', antlers: 'elk', tail: 0.12, gait: 1.05 },
  muledeer: { H: 1.0, B: 1.6, girth: 0.42, N: 0.55, neckUp: 0.65, head: 0.42, leg: 0.06, color: '#8a7a6a', belly: '#b8aa98', rump: '#eeeae0', ears: 0.22, earsUp: true, antlers: 'mule', tail: 0.15, gait: 1.1 },
  moose: { H: 1.9, B: 2.6, girth: 0.68, N: 0.6, neckUp: 0.3, head: 0.75, leg: 0.11, color: '#3a2c22', belly: '#2e241c', antlers: 'moose', bell: true, hump: 0.25, tail: 0.1, gait: 0.85 },
  reindeer: { H: 1.15, B: 1.8, girth: 0.48, N: 0.55, neckUp: 0.5, head: 0.45, leg: 0.07, color: '#7a6e62', belly: '#e9e4da', neckCol: '#e9e4da', antlers: 'reindeer', tail: 0.12, gait: 1.1 },
  goat: { H: 0.95, B: 1.4, girth: 0.42, N: 0.4, neckUp: 0.55, head: 0.38, leg: 0.07, color: '#f1efe8', belly: '#e9e6dd', horns: 'goat', beard: true, tail: 0.12, gait: 1.1 },
  fox: { H: 0.38, B: 0.7, girth: 0.17, N: 0.2, neckUp: 0.5, head: 0.24, leg: 0.03, color: '#b8541e', belly: '#f1ece2', socks: '#1e1a18', ears: 0.09, earsUp: true, tail: 0.45, bushy: true, tailTip: '#f4f2ee', gait: 2.0 },
  wolf: { H: 0.8, B: 1.25, girth: 0.3, N: 0.35, neckUp: 0.45, head: 0.38, leg: 0.055, color: '#7a7670', belly: '#cfcbc2', ears: 0.11, earsUp: true, tail: 0.5, bushy: true, gait: 1.4 },
  hare: { H: 0.3, B: 0.5, girth: 0.14, N: 0.08, neckUp: 0.6, head: 0.16, leg: 0.03, color: '#f4f4f2', belly: '#f4f4f2', ears: 0.13, earsUp: true, earTips: '#1e1e1e', tail: 0.05, gait: 2.6, hop: true },
  bear: { H: 1.1, B: 1.9, girth: 0.6, N: 0.3, neckUp: 0.1, head: 0.5, leg: 0.15, color: '#5a3f28', belly: '#4a3422', hump: 0.25, ears: 0.08, tail: 0.08, gait: 0.75, round: true },
  jaguar: { H: 0.7, B: 1.5, girth: 0.36, N: 0.3, neckUp: 0.3, head: 0.35, leg: 0.08, color: '#c99a4a', belly: '#f1e8d6', pattern: 'rosettes', tail: 0.75, gait: 1.0 },
  monkey: { H: 0.4, B: 0.45, girth: 0.14, N: 0.08, neckUp: 0.6, head: 0.16, leg: 0.035, color: '#3a2e26', belly: '#5a4a3a', tail: 0.75, tailUp: true, gait: 2.2, long: true },
  wildboar: { H: 0.85, B: 1.4, girth: 0.42, N: 0.25, neckUp: 0.1, head: 0.5, leg: 0.06, color: '#3a2e26', belly: '#3a2e26', mane: true, tusks: 0.12, tail: 0.25, gait: 1.4 },
};

function buildBeast(T, s) {
  const S = new Shape();
  const H = s.H, B = s.B, G = s.girth;
  const coat = hex(s.color), bel = hex(s.belly), neckC = s.neckCol ? hex(s.neckCol) : coat;
  const legLen = H * (s.long ? 0.6 : 0.58) - G * 0.1;
  const bodyY = legLen + G * 0.55;
  const patternCol = (x, y, z, base) => {
    if (s.pattern === 'zebra') { const v = Math.sin((z * 9.5 + Math.sin(y * 3.0) * 1.2 + (y > bodyY + G * 0.2 ? z * 0 : 0)) * 2.2 + y * (z < -B * 0.2 ? 6.0 : 1.5)); return v > 0.15 ? hex('#141414') : base; }
    if (s.pattern === 'giraffe') { const cx = Math.floor(z * 4.2 + Math.sin(y * 5) * 0.5), cy = Math.floor(y * 4.2 + Math.sin(z * 5) * 0.5); const f = (Math.abs(Math.sin(cx * 12.9 + cy * 78.2)) * 0.5 + 0.5); const ex = Math.abs(Math.sin(z * 13.1 + y * 2.0)) < 0.18 || Math.abs(Math.sin(y * 13.1 + z * 2.0)) < 0.18; return ex ? hex('#f1e4c4') : base.map((q) => q * (0.55 + 0.25 * f)); }
    if (s.pattern === 'spots') { const v = Math.sin(z * 31) * Math.sin(y * 29 + x * 20); return v > 0.65 ? base.map((q) => q * 0.4) : base; }
    if (s.pattern === 'rosettes') { const v = Math.abs(Math.sin(z * 27) * Math.sin(y * 25 + x * 21)); return v > 0.55 && v < 0.85 ? hex('#1e1a16') : base; }
    return base;
  };
  // torso
  const st = [];
  for (let i = 0; i <= 12; i++) {
    const k = i / 12, z = -B / 2 + k * B;
    let r = Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + k * 0.82)), 0.5) * G * 0.55;
    let y = bodyY + (s.slope ?? 0) * (k - 0.5) * H;
    const hump = s.hump ? s.hump * Math.exp(-((k - 0.55) ** 2) / 0.02) : 0;
    st.push({ z, rx: r * (s.round ? 1.15 : 0.92), ry: r + hump * 0.5, y: y + hump * 0.5, k });
  }
  S.tube(st, { part: 0, seg: 16, color: (a, sta, x, y) => patternCol(x, y, sta.z, Math.cos(a) > 0.35 ? bel : (s.rump && sta.k < 0.12 ? hex(s.rump) : coat)) });
  // neck and head (part 4 neck, 5 head)
  const nb = [0, bodyY + G * 0.15, B / 2 - G * 0.15];
  const nu = s.neckUp;
  const ne = [0, nb[1] + Math.sin(nu) * s.N, nb[2] + Math.cos(nu) * s.N];
  const neckPts = s.neckDip ? [nb, [0, nb[1] - s.N * 0.1, nb[2] + s.N * 0.45], ne] : [nb, [0, (nb[1] + ne[1]) / 2, (nb[2] + ne[2]) / 2 + s.N * 0.04], ne];
  S.limb(neckPts, [G * 0.42, G * 0.32, s.head * 0.32], { part: 4, seg: 12, color: (k, a) => patternCol(0, lerp(nb[1], ne[1], k), lerp(nb[2], ne[2], k), Math.cos(a) < -0.3 && s.mane ? hex(s.mane === 'lion' ? '#5a3a1e' : '#1a1a1a') : neckC) });
  if (s.mane === 'lion') S.limb([[0, nb[1] - G * 0.1, nb[2] - G * 0.1], [0, ne[1], ne[2] - s.head * 0.1]], [G * 0.62, s.head * 0.62], { part: 4, seg: 12, color: () => hex('#6a4220') });
  if (s.bell) S.limb([[0, ne[1] - s.head * 0.35, ne[2]], [0, ne[1] - s.head * 0.85, ne[2] - 0.05]], [0.06, 0.03], { part: 4, seg: 6, color: () => coat });
  if (s.beard) S.limb([[0, ne[1] - s.head * 0.3, ne[2] + s.head * 0.2], [0, ne[1] - s.head * 0.7, ne[2] + s.head * 0.15]], [s.head * 0.1, s.head * 0.02], { part: 5, seg: 5, color: () => hex('#2a2622') });
  const hd = [0, -Math.sin(0.9) * s.head, Math.cos(0.9) * s.head]; // the head points down and forward
  const hTip = [ne[0], ne[1] + hd[1], ne[2] + hd[2]];
  S.limb([ne, [0, lerp(ne[1], hTip[1], 0.5), lerp(ne[2], hTip[2], 0.5)], hTip], [s.head * 0.28, s.head * 0.24, s.head * 0.13], { part: 5, seg: 10, color: (k) => (k > 0.85 ? hex('#1e1a18') : neckC) });
  if (s.trunk) S.limb([hTip, [0, hTip[1] - s.trunk * 0.5, hTip[2] + 0.12], [0, hTip[1] - s.trunk * 0.9, hTip[2] + 0.1], [0, hTip[1] - s.trunk, hTip[2] + 0.18]], [0.16, 0.12, 0.08, 0.06], { part: 6, seg: 8, color: () => coat });
  if (s.tusks) for (const sd of [-1, 1]) S.limb([[sd * s.head * 0.15, hTip[1] + 0.05, hTip[2] - 0.05], [sd * s.head * 0.22, hTip[1] - s.tusks * 0.4, hTip[2] + s.tusks * 0.5], [sd * s.head * 0.18, hTip[1] - s.tusks * 0.3, hTip[2] + s.tusks * 0.85]], [0.05 * s.head, 0.04 * s.head, 0.015 * s.head], { part: 5, seg: 6, color: () => hex('#efe8d6') });
  if (s.ears) for (const sd of [-1, 1]) {
    const e = s.ears, ex = sd * s.head * 0.22, ey = ne[1] + s.head * 0.05, ez = ne[2] - s.head * 0.05;
    const tipC = s.earTips ? hex(s.earTips) : coat;
    if (s.earsUp) S.flat([[ex, ey, ez], [ex + sd * e * 0.35, ey + e, ez - e * 0.15], [ex + sd * e * 0.05, ey + e * 0.15, ez - e * 0.25]], (q) => (q[1] > ey + e * 0.8 ? tipC : coat), 7, sd);
    else S.flat([[ex, ey + e * 0.15, ez], [ex + sd * e * 0.8, ey + e * 0.2, ez - e * 0.25], [ex + sd * e * 0.9, ey - e * 0.6, ez - e * 0.35], [ex + sd * e * 0.2, ey - e * 0.8, ez - e * 0.1]], coat, 7, sd);
  }
  if (s.ossicones) for (const sd of [-1, 1]) S.limb([[sd * 0.06, ne[1] + 0.05, ne[2]], [sd * 0.07, ne[1] + 0.2, ne[2] - 0.02]], [0.025, 0.03], { part: 5, seg: 5, color: () => hex('#2a1e14') });
  // horns and antlers (on the head)
  const hornBase = [0, ne[1] + s.head * 0.12, ne[2] - s.head * 0.02];
  const hornC = () => hex(s.horns === 'goat' ? '#1a1a1a' : '#2a241e');
  if (s.horns === 'cow' || s.horns === 'buffalo') for (const sd of [-1, 1]) S.limb([[sd * 0.05, hornBase[1], hornBase[2]], [sd * s.head * 0.55, hornBase[1] - 0.04, hornBase[2] - 0.02], [sd * s.head * 0.7, hornBase[1] + s.head * 0.35, hornBase[2] - 0.05]], [s.head * 0.09, s.head * 0.06, s.head * 0.015], { part: 5, seg: 6, color: hornC });
  if (s.horns === 'lyre' || s.horns === 'straight' || s.horns === 'goat') for (const sd of [-1, 1]) { const hl = s.head * (s.horns === 'lyre' ? 1.6 : 1.1); S.limb([[sd * 0.03, hornBase[1], hornBase[2]], [sd * hl * 0.25, hornBase[1] + hl * 0.5, hornBase[2] - hl * 0.25], [sd * hl * (s.horns === 'lyre' ? 0.12 : 0.15), hornBase[1] + hl, hornBase[2] - hl * (s.horns === 'goat' ? 0.4 : 0.15)]], [s.head * 0.06, s.head * 0.04, s.head * 0.01], { part: 5, seg: 5, color: hornC }); }
  if (s.antlers) {
    const ac = () => hex('#d8c8a8');
    const big = s.antlers === 'elk' ? 1.1 : s.antlers === 'reindeer' ? 1.0 : s.antlers === 'mule' ? 0.65 : 0.0;
    for (const sd of [-1, 1]) {
      if (s.antlers === 'moose') {
        const bx = sd * 0.12;
        S.limb([[bx, hornBase[1], hornBase[2]], [sd * 0.45, hornBase[1] + 0.12, hornBase[2] - 0.05]], [0.05, 0.04], { part: 5, seg: 5, color: ac });
        S.flat([[sd * 0.4, hornBase[1] + 0.08, hornBase[2] - 0.05], [sd * 0.95, hornBase[1] + 0.45, hornBase[2] - 0.1], [sd * 1.0, hornBase[1] + 0.2, hornBase[2] + 0.15], [sd * 0.7, hornBase[1] + 0.05, hornBase[2] + 0.2]], ac(), 5, sd);
      } else {
        const beam = [];
        for (let i = 0; i <= 6; i++) { const k = i / 6; beam.push([sd * (0.06 + k * 0.45 * big), hornBase[1] + k * 1.05 * big, hornBase[2] - k * 0.55 * big + Math.sin(k * 3) * 0.15 * big]); }
        S.limb(beam, beam.map((_, i) => 0.045 * big * (1 - i * 0.12)), { part: 5, seg: 5, color: ac });
        for (let t = 1; t < 6; t++) { const b = beam[t]; S.limb([b, [b[0] + sd * 0.04, b[1] + 0.28 * big, b[2] + 0.18 * big]], [0.025 * big, 0.008], { part: 5, seg: 4, color: ac }); }
      }
    }
  }
  // legs: upper (parts 8-11) and lower (12-15) each; front legs at +z
  const legs = [[-1, 1], [1, 1], [-1, -1], [1, -1]];
  legs.forEach(([sd, fr], i) => {
    const x = sd * G * 0.3, z = fr * (B / 2 - G * 0.35);
    const top = [x, bodyY - G * 0.1, z], knee = [x, legLen * 0.5, z + (fr > 0 ? 0.0 : -0.05 * H)], foot = [x, 0.02, z + (fr > 0 ? 0.02 : 0)];
    const lc = (k) => (s.socks && k > 0.6 ? hex(s.socks) : s.trunk ? coat : k > 0.92 ? hex('#1e1a18') : coat);
    S.limb([top, [x, (top[1] + knee[1]) / 2, (top[2] + knee[2]) / 2], knee], [s.leg * 1.6, s.leg * 1.25, s.leg], { part: 8 + i, side: sd, seg: 8, color: (k) => patternCol(x, lerp(top[1], knee[1], k), z, lc(k * 0.5)) });
    S.limb([knee, [x, knee[1] * 0.5, (knee[2] + foot[2]) / 2], foot], [s.leg, s.leg * 0.85, s.leg * (s.trunk ? 1.3 : 0.75)], { part: 12 + i, side: sd, seg: 8, color: (k) => patternCol(x, lerp(knee[1], 0, k), z, lc(0.5 + k * 0.5)) });
  });
  // tail (part 16)
  const tb = [0, bodyY + G * 0.25, -B / 2 + G * 0.05];
  const tl = s.tail;
  const tPts = s.tailUp ? [tb, [0, tb[1] + tl * 0.6, tb[2] - tl * 0.3], [0, tb[1] + tl * 0.9, tb[2] - tl * 0.35]] : [tb, [0, tb[1] - tl * 0.45, tb[2] - tl * 0.3], [0, tb[1] - tl * 0.85, tb[2] - tl * 0.38]];
  S.limb(tPts, s.bushy ? [G * 0.18, G * 0.3, G * 0.12] : [G * 0.07, G * 0.04, s.tuft ? G * 0.1 : G * 0.02], { part: 16, seg: 7, color: (k) => (s.tailTip && k > 0.8 ? hex(s.tailTip) : s.tuft && k > 0.85 ? hex('#2a1e14') : s.pattern === 'zebra' && k > 0.7 ? hex('#141414') : coat) });
  const g = S.geometry(T);
  return { geometry: g, bodyY, legLen, nb, ne, tb, B, G };
}

function beastMaterial(T, spec, dims) {
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  const f = (v) => v.map((x) => x.toFixed(4)).join(', ');
  const zF = dims.B / 2 - dims.G * 0.35, zB = -zF;
  const depth = animated(T, mat, {}, 'attribute float aPart; attribute float aSide; attribute vec4 iA;', `
  // iA: gait phase, walking (0 still .. 1 full stride), head down (0 up .. 1 to the ground), ear/tail flick
  float ph = iA.x, walk = iA.y, down = iA.z, fl = iA.w;
  float sw = 0.42 * walk;
  // legs: diagonal pairs (a walk); each upper leg swings at the hip, the lower leg folds at the knee as it comes forward
  if (aPart >= 8.0 && aPart <= 15.0) {
    float li = mod(aPart - 8.0, 4.0);
    float off = li == 0.0 ? 0.0 : li == 1.0 ? 3.1416 : li == 2.0 ? 3.1416 + 0.9 : 0.9;
    float fr = li < 2.0 ? 1.0 : -1.0;
    float a = sw * sin(ph + off);
    float bend = walk * max(0.0, sin(ph + off + 1.3)) * 0.9 * (fr > 0.0 ? 1.0 : -0.7);
    vec3 hip = vec3(aSide * ${(dims.G * 0.3).toFixed(4)}, ${(dims.bodyY - dims.G * 0.1).toFixed(4)}, fr > 0.0 ? ${zF.toFixed(4)} : ${zB.toFixed(4)});
    vec3 knee = vec3(hip.x, ${(dims.legLen * 0.5).toFixed(4)}, hip.z);
    if (aPart >= 12.0) turn(p, n, knee, rotX(bend));
    turn(p, n, hip, rotX(a));
  }
  // neck and head: down to drink or graze, nodding as it walks
  if (aPart >= 4.0 && aPart <= 7.0) {
    vec3 nb = vec3(${f(dims.nb)});
    float nod = sin(ph * 2.0) * 0.05 * walk;
    turn(p, n, nb, rotX(down * ${(spec.H > 2.5 ? 1.25 : 1.05).toFixed(3)} + nod));
    if (aPart == 6.0) turn(p, n, nb + vec3(0.0, 0.0, 0.0), rotX(sin(ph * 0.7) * 0.08));
    if (aPart == 7.0) { vec3 ep = vec3(aSide * 0.1, ${(dims.ne[1]).toFixed(4)}, ${(dims.ne[2]).toFixed(4)}); turn(p, n, rotX(down * 1.05) * (ep - nb) + nb, rotY(aSide * sin(fl * 6.0) * 0.25)); }
  }
  if (aPart == 16.0) turn(p, n, vec3(${f(dims.tb)}), rotY(sin(ph * 1.3 + fl * 3.0) * 0.35));
  // the body rises and falls with each step
  p.y += abs(sin(ph)) * 0.025 * walk * ${spec.H.toFixed(3)} ${spec.hop ? '+ max(0.0, sin(ph)) * 0.25 * walk' : ''};`, `beast-${spec.H}-${spec.B}-${spec.N}`);
  return { mat, depth };
}

// ---------------------------------------------------------------- particles: splashes, spouts, fireflies, snow, leaves
const PART_VS = /* glsl */`
attribute vec4 aP; // x, y, z, size
attribute vec4 aC; // r, g, b, brightness (negative: lit, not glowing)
uniform float uPx;
varying vec4 vC;
void main() {
  vC = aC;
  vec4 mv = modelViewMatrix * vec4(aP.xyz, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aP.w * uPx / max(-mv.z, 0.1);
  if (aP.w <= 0.0) gl_PointSize = 0.0;
}`;
const PART_FS = /* glsl */`
uniform vec3 uLight;
varying vec4 vC;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = dot(q, q) * 4.0;
  if (r > 1.0) discard;
  float a = exp(-r * 2.5);
  vec3 c = vC.a < 0.0 ? vC.rgb * uLight : vC.rgb * vC.a;
  float op = vC.a < 0.0 ? -vC.a : 1.0; // a lit particle carries its opacity, negated
  gl_FragColor = vec4(c * a * op, a * op);
}`;

// ---------------------------------------------------------------- the zoo
export class Fauna {
  constructor(T, ctx, kit) {
    this.T = T; this.ctx = ctx; this.kit = kit;
    this.kinds = new Map(); // key -> { mesh, attrs, max, used }
    this.actors = [];       // behaviours, each with update(life, dt)
    this.r = rng(91);
    this.particles = null;
  }

  // ---- drawing: one instanced mesh per species, reused by every behaviour ----
  kind(group, name, max) {
    const key = group + ':' + name;
    if (this.kinds.has(key)) { const k = this.kinds.get(key); if (max > k.max) console.warn('fauna: more wanted than made', key); return k; }
    const T = this.T;
    let geo, built;
    if (group === 'bird') { geo = buildBird(T, BIRDS[name]); built = birdMaterial(T, this.kit, BIRDS[name]); }
    else if (group === 'swim') { geo = buildSwimmer(T, SWIMMERS[name]); built = swimMaterial(T, SWIMMERS[name]); }
    else { const b = buildBeast(T, BEASTS[name]); geo = b.geometry; built = beastMaterial(T, BEASTS[name], b); }
    const iA = new T.InstancedBufferAttribute(new Float32Array(max * 4), 4); iA.setUsage(T.DynamicDrawUsage);
    const iB = new T.InstancedBufferAttribute(new Float32Array(max * 4), 4); iB.setUsage(T.DynamicDrawUsage);
    geo.setAttribute('iA', iA); geo.setAttribute('iB', iB);
    const mesh = new T.InstancedMesh(geo, built.mat, max);
    mesh.customDepthMaterial = built.depth;
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.ctx.world.add(mesh);
    const k = { mesh, iA, iB, max, used: 0, m: new T.Matrix4(), q: new T.Quaternion(), e: new T.Euler(0, 0, 0, 'YXZ'), v: new T.Vector3(), s: new T.Vector3() };
    this.kinds.set(key, k);
    return k;
  }
  // put one animal of a kind this frame: position, heading (yaw), pitch, roll, scale, and its animation values
  put(k, x, y, z, yaw, pitch, roll, scale, a, b = [0, 0, 0, 0]) {
    if (k.used >= k.max) return;
    const i = k.used++;
    k.e.set(pitch, yaw, roll);
    k.q.setFromEuler(k.e);
    k.m.compose(k.v.set(x, y, z), k.q, k.s.set(scale, scale, scale));
    k.mesh.setMatrixAt(i, k.m);
    k.iA.array.set(a, i * 4); k.iB.array.set(b, i * 4);
  }

  // ---- particles ----
  ensureParticles(max = 6000) {
    if (this.particles) return this.particles;
    const T = this.T;
    const g = new T.BufferGeometry();
    const aP = new T.BufferAttribute(new Float32Array(max * 4), 4), aC = new T.BufferAttribute(new Float32Array(max * 4), 4);
    aP.setUsage(T.DynamicDrawUsage); aC.setUsage(T.DynamicDrawUsage);
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(max * 3), 3));
    g.setAttribute('aP', aP); g.setAttribute('aC', aC);
    g.boundingSphere = new T.Sphere(new T.Vector3(), 1e6);
    const mat = new T.ShaderMaterial({ vertexShader: PART_VS, fragmentShader: PART_FS, uniforms: { uPx: { value: 900 }, uLight: { value: new T.Vector3(1, 1, 1) } }, transparent: true, depthWrite: false, blending: T.NormalBlending, premultipliedAlpha: true });
    const pts = new T.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 10;
    this.ctx.world.add(pts);
    this.particles = { g, aP, aC, mat, max, list: [], used: 0 };
    return this.particles;
  }
  // a burst: spray off a jump, a whale's blow
  burst(x, y, z, { n = 40, speed = 2.5, up = 3, size = 0.12, life = 1.6, color = [0.9, 0.93, 0.95], lit = true, drag = 0.6, spread = 1, rise = 0 } = {}) {
    const P = this.ensureParticles();
    for (let i = 0; i < n; i++) {
      const a = this.r() * TAU, v = this.r() * speed * spread;
      P.list.push({ x, y, z, vx: Math.cos(a) * v, vy: up * (0.5 + this.r() * 0.8), vz: Math.sin(a) * v, born: this.now, life: life * (0.6 + this.r() * 0.6), size: size * (0.5 + this.r()), color, lit, drag, rise });
    }
    if (P.list.length > P.max) P.list.splice(0, P.list.length - P.max);
  }
  stepParticles(life) {
    const P = this.particles;
    if (!P) return;
    const dt = life.dt;
    let n = 0;
    const amb = this.ctx.lightNow ?? [1, 1, 1];
    P.mat.uniforms.uLight.value.set(...amb);
    P.mat.uniforms.uPx.value = (this.ctx.pxScale ?? 900);
    P.list = P.list.filter((p) => life.t - p.born < p.life);
    for (const p of P.list) {
      if (n >= P.max) break;
      const age = (life.t - p.born) / p.life;
      if (p.flow) p.flow(p, life); else {
        p.vy -= (p.rise ? -p.rise : 9.8) * dt; p.vx *= 1 - p.drag * dt; p.vz *= 1 - p.drag * dt; p.vy *= 1 - p.drag * 0.3 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        if (!p.rise && p.y < this.ctx.level && p.vy < 0) { p.y = this.ctx.level; p.life = 0; }
      }
      P.aP.array.set([p.x, p.y, p.z, p.size * (p.grow ? 1 + age * p.grow : 1)], n * 4);
      const fade = p.glow ? p.glow(p, life) : (1 - age);
      P.aC.array.set([p.color[0], p.color[1], p.color[2], p.lit ? -(p.op ?? 0.8) : fade], n * 4);
      if (p.lit) P.aP.array[n * 4 + 3] *= Math.sqrt(Math.max(fade, 0));
      n++;
    }
    for (let i = n; i < P.used; i++) P.aP.array[i * 4 + 3] = 0;
    P.used = n;
    P.aP.needsUpdate = true; P.aC.needsUpdate = true;
  }
  // a steady field of particles (snowfall, fireflies, falling leaves, butterflies, dragonflies, spray in the air)
  field(make) { this.ensureParticles(); this.actors.push({ update: (life) => make(life, this.particles) }); }

  // ---- behaviours ----
  add(actor) { this.actors.push(actor); return actor; }
  update(life) {
    this.now = life.t;
    for (const k of this.kinds.values()) k.used = 0;
    const hour = life.hour ?? 12;
    for (const a of this.actors) a.update(life, hour);
    for (const k of this.kinds.values()) {
      k.mesh.count = k.used;
      k.mesh.instanceMatrix.needsUpdate = true; k.iA.needsUpdate = true; k.iB.needsUpdate = true;
    }
    this.stepParticles(life);
  }

  // When something is about: 'day', 'night', 'dawn', 'dusk', 'twilight' (dawn or dusk), 'always', or a function.
  static active(when, life) {
    const el = life.sun[1];
    if (typeof when === 'function') return when(life);
    switch (when) {
      case 'day': return el > 0.02;
      case 'night': return el < -0.1;
      case 'dawn': return el > -0.15 && el < 0.3 && (life.hour ?? 12) < 12;
      case 'dusk': return el > -0.15 && el < 0.3 && (life.hour ?? 12) >= 12;
      case 'twilight': return el > -0.15 && el < 0.3;
      case 'notnight': return el > -0.08;
      default: return true;
    }
  }

  // A flock: boids inside a box, steering home; or crossing the view and gone (then back after a while).
  flock(name, { n = 20, center = [0, 30, 200], box = [200, 30, 150], speed = 9, when = 'day', mode = 'wander', every = [60, 240], from, to, alt, vform = false, scale = 1, murmur = false } = {}) {
    const k = this.kind('bird', name, n);
    const spec = BIRDS[name];
    const r = rng(n * 17 + name.length);
    const birds = Array.from({ length: n }, (_, i) => ({ p: [center[0] + (r() - 0.5) * box[0], center[1] + (r() - 0.5) * box[1], center[2] + (r() - 0.5) * box[2]], v: [(r() - 0.5) * speed, 0, (r() - 0.5) * speed], ph: r() * TAU, flapK: 1, gl: 0, i }));
    let state = mode === 'cross' ? 'away' : 'here', next = 0, t0 = 0;
    return this.add({
      update: (life) => {
        const on = Fauna.active(when, life);
        const dt = Math.min(life.dt, 0.05);
        if (mode === 'cross') {
          if (state === 'away') { if (on && life.t > next) { state = 'here'; t0 = life.t; } else return; }
          const dur = Math.hypot(to[0] - from[0], to[2] - from[2]) / speed;
          const k2 = (life.t - t0) / dur;
          if (k2 > 1) { state = 'away'; next = life.t + every[0] + r() * (every[1] - every[0]); return; }
          const dir = Math.atan2(to[0] - from[0], to[2] - from[2]);
          for (const b of birds) {
            const row = b.i, side = row % 2 ? 1 : -1, rank = Math.ceil(row / 2);
            const off = vform ? [Math.cos(dir) * side * rank * spec.span * 0.9, rank * 0.15, -Math.sin(dir) * side * rank * spec.span * 0.9 - 0] : [(r() - 0.5) * 0, 0, 0];
            const back = vform ? rank * spec.L * 1.4 : 0;
            const x = lerp(from[0], to[0], k2) + off[0] - Math.sin(dir) * back + Math.sin(b.i * 1.7 + life.t * 0.3) * 0.6;
            const y = lerp(from[1], to[1], k2) + off[1] + Math.sin(life.t * 0.5 + b.i) * 0.4;
            const z = lerp(from[2], to[2], k2) + off[2] - Math.cos(dir) * back;
            b.ph += dt * spec.hz * TAU;
            this.put(k, x, y, z, dir, 0, 0, scale, [b.ph + b.i * 0.4, 0.55, 0, 0]);
          }
          return;
        }
        if (!on) return;
        // boids
        for (const b of birds) {
          let ax = 0, ay = 0, az = 0, cx = 0, cy = 0, cz = 0, vx = 0, vy = 0, vz = 0, c = 0;
          for (const o of birds) {
            if (o === b) continue;
            const dx = o.p[0] - b.p[0], dy = o.p[1] - b.p[1], dz = o.p[2] - b.p[2], d2 = dx * dx + dy * dy + dz * dz;
            const R2 = (murmur ? 6 : 14) ** 2;
            if (d2 < R2) {
              cx += o.p[0]; cy += o.p[1]; cz += o.p[2]; vx += o.v[0]; vy += o.v[1]; vz += o.v[2]; c++;
              const sep = (murmur ? 1.2 : 3) ** 2;
              if (d2 < sep) { ax -= dx / (d2 + 0.01) * 4; ay -= dy / (d2 + 0.01) * 4; az -= dz / (d2 + 0.01) * 4; }
            }
          }
          if (c) { ax += (cx / c - b.p[0]) * 0.4 + (vx / c - b.v[0]) * 0.9; ay += (cy / c - b.p[1]) * 0.4 + (vy / c - b.v[1]) * 0.9; az += (cz / c - b.p[2]) * 0.4 + (vz / c - b.v[2]) * 0.9; }
          // home: back toward the middle of its area; a slow turning target so the flock sweeps around
          const tx = center[0] + Math.sin(life.t * 0.05 + 1) * box[0] * 0.35, ty = center[1] + Math.sin(life.t * 0.07) * box[1] * 0.3, tz = center[2] + Math.cos(life.t * 0.045) * box[2] * 0.35;
          ax += (tx - b.p[0]) * 0.02; ay += (ty - b.p[1]) * 0.05; az += (tz - b.p[2]) * 0.02;
          if (alt) { const g = this.ctx.heightAt(b.p[0], b.p[2]); if (b.p[1] < g + alt) ay += (g + alt - b.p[1]) * 0.5; }
          if (b.p[1] < this.ctx.level + 2) ay += 3;
          b.v[0] += ax * dt; b.v[1] += ay * dt; b.v[2] += az * dt;
          const sp = Math.hypot(...b.v), want = speed * (murmur ? 1.6 : 1);
          const f = clamp(want / (sp || 1), 0.7, 1.3);
          b.v = b.v.map((v) => v * lerp(1, f, 0.1));
          b.p[0] += b.v[0] * dt; b.p[1] += b.v[1] * dt; b.p[2] += b.v[2] * dt;
          // flapping, or gliding with the wings held out
          const climbing = b.v[1] > 0.4;
          if (r() < dt * 0.4) b.gl = r() < spec.glide && !climbing ? 1 : 0;
          b.flapK = lerp(b.flapK, b.gl ? 0.03 : 0.62, dt * 2);
          b.ph += dt * spec.hz * TAU * (b.gl ? 0.2 : 1);
          const yaw = Math.atan2(b.v[0], b.v[2]), pitch = -Math.atan2(b.v[1], Math.hypot(b.v[0], b.v[2])) * 0.7;
          const bank = clamp((ax * Math.cos(yaw) - az * Math.sin(yaw)) * -0.03, -0.9, 0.9);
          this.put(k, b.p[0], b.p[1], b.p[2], yaw, pitch, bank, scale, [b.ph, b.flapK, 0, 0]);
        }
      },
    });
  }

  // Soaring in circles on a thermal (eagles, vultures, hawks, frigatebirds), now and then gliding off and back.
  soar(name, { n = 3, center = [0, 120, 400], radius = 60, when = 'day', speed = 11, scale = 1 } = {}) {
    const k = this.kind('bird', name, n);
    const r = rng(n * 5 + name.length);
    const birds = Array.from({ length: n }, (_, i) => ({ a: r() * TAU, rad: radius * (0.6 + r() * 0.6), h: center[1] + (r() - 0.5) * 40, ph: r() * TAU, dir: r() < 0.5 ? 1 : -1, flapUntil: 0 }));
    return this.add({
      update: (life) => {
        if (!Fauna.active(when, life)) return;
        const dt = Math.min(life.dt, 0.05);
        for (const b of birds) {
          b.a += b.dir * speed / b.rad * dt;
          b.h += Math.sin(life.t * 0.05 + b.a) * dt * 0.8;
          const x = center[0] + Math.cos(b.a) * b.rad + Math.sin(life.t * 0.01) * 30, z = center[2] + Math.sin(b.a) * b.rad * 0.6;
          if (r() < dt * 0.05) b.flapUntil = life.t + 2;
          const flap = life.t < b.flapUntil ? 0.5 : 0.02;
          b.ph += dt * BIRDS[name].hz * TAU * (flap > 0.1 ? 1 : 0.1);
          const yaw = Math.atan2(-Math.sin(b.a) * b.dir, Math.cos(b.a) * b.dir * 0.6);
          this.put(k, x, b.h, z, yaw, 0, -b.dir * 0.35, scale, [b.ph, flap, 0, 0]);
        }
      },
    });
  }

  // Birds that come down, walk about pecking, and fly off again (doves on the terrace).
  ground(name, { n = 6, area = [[-2, 3], [3, 6.5]], y: y0 = null, when = 'day', every = [40, 160], stay = [40, 120], from = [12, 8, 30], scale = 1 } = {}) {
    const k = this.kind('bird', name, n);
    const spec = BIRDS[name];
    const r = rng(n * 3 + 11);
    const gy = (x, z) => y0 ?? this.ctx.heightAt(x, z); // a fixed floor (the terrace), or the ground
    const birds = Array.from({ length: n }, (_, i) => ({ state: 'away', at: r() * every[1], p: [0, 0, 0], tgt: [0, 0, 0], ph: r() * TAU, peck: 0, yaw: 0, i }));
    return this.add({
      update: (life) => {
        const on = Fauna.active(when, life);
        const dt = Math.min(life.dt, 0.05);
        for (const b of birds) {
          if (b.state === 'away') {
            if (on && life.t > b.at) {
              b.state = 'in'; b.p = [from[0] + (r() - 0.5) * 8, from[1] + r() * 4, from[2] + (r() - 0.5) * 8];
              b.tgt = [lerp(area[0][0], area[0][1], r()), 0, lerp(area[1][0], area[1][1], r())];
              b.tgt[1] = gy(b.tgt[0], b.tgt[2]);
              b.leaveAt = life.t + stay[0] + r() * (stay[1] - stay[0]);
            } else continue;
          }
          const d = [b.tgt[0] - b.p[0], b.tgt[1] - b.p[1], b.tgt[2] - b.p[2]], dist = Math.hypot(...d);
          if (b.state === 'in' || b.state === 'out') {
            const sp = b.state === 'in' ? Math.min(7, 1 + dist * 0.7) : 8;
            const v = d.map((x) => x / (dist || 1) * sp);
            b.p = b.p.map((x, j) => x + v[j] * dt);
            b.yaw = Math.atan2(v[0], v[2]);
            b.ph += dt * spec.hz * TAU;
            const landing = b.state === 'in' && dist < 1.5;
            this.put(k, b.p[0], b.p[1], b.p[2], b.yaw, landing ? -0.4 : 0, 0, scale, [b.ph, landing ? 0.9 : 0.7, 0, landing ? 1 : 0]);
            if (b.state === 'in' && dist < 0.08) { b.state = 'walk'; b.p = b.tgt.slice(); b.tgt = b.p.slice(); }
            if (b.state === 'out' && dist < 1) { b.state = 'away'; b.at = life.t + every[0] + r() * (every[1] - every[0]); }
            continue;
          }
          // walking and pecking
          if (life.t > b.leaveAt || !on) { b.state = 'out'; b.tgt = [b.p[0] + (r() - 0.5) * 30, 15 + r() * 10, b.p[2] + 25 + r() * 20]; continue; }
          if (dist < 0.02) { if (r() < dt * 0.5) { const nx = clamp(b.p[0] + (r() - 0.5) * 0.8, area[0][0], area[0][1]), nz = clamp(b.p[2] + (r() - 0.5) * 0.8, area[1][0], area[1][1]); b.tgt = [nx, gy(nx, nz), nz]; } }
          else { const v = d.map((x) => x / dist * 0.25); b.p = b.p.map((x, j) => x + v[j] * dt); b.yaw = Math.atan2(v[0], v[2]); }
          if (r() < dt * 0.8) b.peck = 0.35;
          b.peck = Math.max(0, b.peck - dt);
          const bob = dist > 0.02 ? Math.sin(life.t * 9 + b.i) * 0.15 : 0;
          this.put(k, b.p[0], gy(b.p[0], b.p[2]), b.p[2], b.yaw, 0, 0, scale, [0, 0, 1, 1], [b.peck > 0 ? 0.9 * Math.sin(b.peck / 0.35 * Math.PI) : bob, 0, 0, 0]);
        }
      },
    });
  }

  // Waders standing in the shallows (herons, egrets, cranes): still, a slow step, a strike now and then; fly off and in.
  waders(name, { spots, when = 'day', scale = 1 } = {}) {
    const k = this.kind('bird', name, spots.length);
    const r = rng(spots.length * 41);
    const birds = spots.map((s) => ({ ...s, yaw: r() * TAU, strike: 0, step: 0, ph: r() * TAU }));
    return this.add({
      update: (life) => {
        if (!Fauna.active(when, life)) return;
        const dt = life.dt;
        for (const b of birds) {
          if (r() < dt * 0.05) b.strike = 0.6;
          if (r() < dt * 0.08) { b.step = 2.5; b.dir = b.yaw + (r() - 0.5) * 1.2; }
          if (b.step > 0) { b.step -= dt; b.x += Math.sin(b.dir) * 0.15 * dt; b.z += Math.cos(b.dir) * 0.15 * dt; b.yaw = lerp(b.yaw, b.dir, dt * 2); }
          b.strike = Math.max(0, b.strike - dt);
          const neck = b.strike > 0 ? Math.sin(b.strike / 0.6 * Math.PI) * 1.1 : -0.15 + Math.sin(life.t * 0.4 + b.ph) * 0.05;
          const y = (b.y ?? Math.max(this.ctx.heightAt(b.x, b.z), this.ctx.level - 0.25));
          if (b.strike > 0.25 && b.strike - dt <= 0.25) this.ctx.addRing(b.x + Math.sin(b.yaw) * 0.5, b.z + Math.cos(b.yaw) * 0.5, 0.02);
          this.put(k, b.x, y + BIRDS[name].L * 0.55, b.z, b.yaw, -0.05, 0, scale, [0, 0, 1, 1], [neck, 0, 0, 0]);
        }
      },
    });
  }

  // A pod (dolphins, orcas): travelling across far water, each rolling up to breathe; now and then one leaps clear.
  pod(name, { n = 5, from, to, speed = 6, every = [300, 900], leap = 0.35, when = 'notnight', scale = 1 } = {}) {
    const k = this.kind('swim', name, n);
    const spec = SWIMMERS[name];
    const r = rng(n * 23 + 3);
    let t0 = -1, next = 20 + r() * 60;
    const members = Array.from({ length: n }, (_, i) => ({ off: [(r() - 0.5) * 18, (r() - 0.5) * 14], ph: r() * TAU, cyc: 3 + r() * 3, jump: 0, i }));
    return this.add({
      update: (life) => {
        if (t0 < 0) { if (Fauna.active(when, life) && life.t > next) t0 = life.t; else return; }
        const dur = Math.hypot(to[0] - from[0], to[2] - from[2]) / speed;
        const kk = (life.t - t0) / dur;
        if (kk > 1) { t0 = -1; next = life.t + every[0] + r() * (every[1] - every[0]); return; }
        const dir = Math.atan2(to[0] - from[0], to[2] - from[2]);
        const L = this.ctx.level;
        for (const m of members) {
          const x = lerp(from[0], to[0], kk) + m.off[0] * Math.cos(dir) + Math.sin(life.t * 0.2 + m.i) * 2;
          const z = lerp(from[2], to[2], kk) - m.off[0] * Math.sin(dir) + m.off[1];
          // the roll: a slow arc through the surface each cycle
          const c = ((life.t + m.ph * 2) % m.cyc) / m.cyc;
          let y = L - spec.r * 2.5, pitch = 0;
          if (m.jump > 0) {
            const jk = 1 - m.jump / 1.4;
            y = L + Math.sin(jk * Math.PI) * spec.L * 0.9 - spec.r;
            pitch = (0.5 - jk) * 1.6;
            m.jump -= life.dt;
            if (m.jump <= 0) { this.ctx.addRing(x, z, 0.06); this.burst(x, L, z, { n: 70, speed: 2.2, up: 3.5, size: 0.14 * scale * spec.L / 2.5 }); }
          } else if (c < 0.3) {
            const a = c / 0.3;
            y = L - spec.r * 2.2 + Math.sin(a * Math.PI) * spec.r * 2.6;
            pitch = (0.5 - a) * 0.9;
            if (a > 0.45 && a - life.dt / (0.3 * m.cyc) <= 0.45) { this.ctx.addRing(x, z, 0.015 * spec.L); this.burst(x, L + 0.1, z, { n: 10, speed: 0.5, up: 1.2, size: 0.06 * spec.L, life: 0.6 }); if (name === 'orca') this.blow(x, L, z, 0.5); }
            if (c < 0.02 && r() < leap * 0.5) { m.jump = 1.4; this.ctx.addRing(x, z, 0.05); this.burst(x, L, z, { n: 40, speed: 1.6, up: 2.5, size: 0.1 * spec.L / 2.5 }); }
          }
          m.ph += 0; // keeps its rhythm
          this.put(k, x, y, z, dir, pitch, 0, scale, [life.t * 6 + m.i, 0.6, pitch, life.t * 3]);
        }
      },
    });
  }
  // a whale's blow: a column of mist that rises and drifts
  blow(x, y, z, size = 1) {
    this.burst(x, y + 0.3, z, { n: Math.floor(90 * size), speed: 0.7 * size, up: 7 * size, size: 0.55 * size, life: 3.2, color: [0.92, 0.94, 0.96], drag: 1.8, spread: 0.5 });
  }
  // A whale, far out: surfaces a few times blowing, then arches and shows its flukes as it dives; gone a long while.
  whale(name = 'humpback', { area = [[-600, 600], [700, 1600]], every = [400, 1200], when = 'notnight', breach = 0.15, scale = 1 } = {}) {
    const k = this.kind('swim', name, 1);
    const spec = SWIMMERS[name];
    const r = rng(77);
    let t0 = -1, next = 60 + r() * 240, x = 0, z = 0, dir = 0, plan = [];
    return this.add({
      update: (life) => {
        if (t0 < 0) {
          if (!Fauna.active(when, life) || life.t < next) return;
          t0 = life.t; x = lerp(area[0][0], area[0][1], r()); z = lerp(area[1][0], area[1][1], r()); dir = r() * TAU;
          plan = r() < breach ? ['breach', 'blow', 'blow', 'dive'] : ['blow', 'blow', 'blow', 'dive'];
        }
        const L = this.ctx.level, step = 9, i = Math.floor((life.t - t0) / step), a = ((life.t - t0) % step) / step;
        if (i >= plan.length) { t0 = -1; next = life.t + every[0] + r() * (every[1] - every[0]); return; }
        x += Math.sin(dir) * 1.8 * life.dt; z += Math.cos(dir) * 1.8 * life.dt;
        const what = plan[i];
        let y = L - spec.r * 3, pitch = 0;
        if (what === 'blow') {
          y = L - spec.r * 2.6 + Math.sin(a * Math.PI) * spec.r * 2.4; pitch = (0.5 - a) * 0.4;
          if (a > 0.3 && a - life.dt / step <= 0.3) { this.blow(x + Math.sin(dir) * spec.L * 0.3, L, z + Math.cos(dir) * spec.L * 0.3, 1.6 * scale); this.ctx.addRing(x, z, 0.08); }
        } else if (what === 'dive') {
          y = L - spec.r * 1.5 + Math.sin(a * Math.PI) * spec.r * 1.8 - a * spec.r * 4; pitch = -a * 1.4; // arches, flukes rise last
        } else if (what === 'breach') {
          const jk = clamp(a * 1.6, 0, 1);
          y = L - spec.L * 0.5 + Math.sin(jk * Math.PI) * spec.L * 0.75; pitch = 1.2 - jk * 2.2;
          if (jk >= 1 && a - life.dt / step < 1 / 1.6) { this.burst(x, L, z, { n: 260, speed: 9, up: 9, size: 1.1, life: 2.6 }); this.ctx.addRing(x, z, 0.25); }
        }
        this.put(k, x, y, z, dir, pitch, what === 'breach' ? a * 2 : 0, scale, [life.t * 1.2, 0.5, pitch, life.t]);
      },
    });
  }

  // Fish jumping: a small fish leaps out and drops back, rings where it went in.
  jumpers(name = 'fish', { area, every = [8, 40], when = 'always', height = 0.6, scale = 1 } = {}) {
    const k = this.kind('swim', name, 3);
    const r = rng(name.length * 9);
    const js = [];
    let next = 5;
    return this.add({
      update: (life) => {
        if (Fauna.active(when, life) && life.t > next) {
          next = life.t + every[0] + r() * (every[1] - every[0]);
          const x = lerp(area[0][0], area[0][1], r()), z = lerp(area[1][0], area[1][1], r());
          js.push({ x, z, dir: r() * TAU, t: life.t, h: height * (0.6 + r() * 0.8) }); this.ctx.addRing(x, z, 0.03);
        }
        for (const j of js) {
          const a = (life.t - j.t) / 0.8;
          if (a > 1) { if (!j.done) { j.done = 1; this.ctx.addRing(j.x + Math.sin(j.dir) * 0.8, j.z + Math.cos(j.dir) * 0.8, 0.035); this.burst(j.x + Math.sin(j.dir) * 0.8, this.ctx.level, j.z + Math.cos(j.dir) * 0.8, { n: 14, speed: 0.6, up: 1.4, size: 0.04 }); } continue; }
          const x = j.x + Math.sin(j.dir) * a * 0.8, z = j.z + Math.cos(j.dir) * a * 0.8, y = this.ctx.level + Math.sin(a * Math.PI) * j.h;
          this.put(k, x, y, z, j.dir, (0.5 - a) * 2.2, 0, scale, [life.t * 20, 1, (0.5 - a) * 2.2, 0]);
        }
        while (js.length && js[0].done) js.shift();
      },
    });
  }
  // Flying fish: out of a wave, a long low glide, and down again.
  flyingFish({ area, every = [20, 90], when = 'day' } = {}) {
    const k = this.kind('swim', 'flyingfish', 6);
    const r = rng(5);
    let group = null, next = 30;
    return this.add({
      update: (life) => {
        if (!group && Fauna.active(when, life) && life.t > next) {
          const x = lerp(area[0][0], area[0][1], r()), z = lerp(area[1][0], area[1][1], r()), dir = r() * TAU;
          group = Array.from({ length: 1 + Math.floor(r() * 5) }, (_, i) => ({ x: x + (r() - 0.5) * 6, z: z + (r() - 0.5) * 6, dir: dir + (r() - 0.5) * 0.3, t: life.t + r() * 1.5, dur: 2.5 + r() * 3 }));
        }
        if (!group) return;
        let alive = 0;
        for (const f of group) {
          const a = (life.t - f.t) / f.dur;
          if (a < 0) { alive++; continue; }
          if (a > 1) { if (!f.done) { f.done = 1; const e = [f.x + Math.sin(f.dir) * 14 * f.dur, f.z + Math.cos(f.dir) * 14 * f.dur]; this.ctx.addRing(e[0], e[1], 0.02); } continue; }
          alive++;
          if (!f.started) { f.started = 1; this.ctx.addRing(f.x, f.z, 0.02); }
          const d = 14 * f.dur * a, x = f.x + Math.sin(f.dir) * d, z = f.z + Math.cos(f.dir) * d;
          const y = this.ctx.level + 0.25 + Math.sin(Math.min(a * 6, 1) * Math.PI / 2) * 0.6 * Math.sin(a * Math.PI) + Math.sin(a * 30) * 0.05;
          this.put(k, x, y, z, f.dir, 0, Math.sin(life.t * 3) * 0.1, 1, [life.t * 30, a < 0.15 ? 1 : 0.05, 0, 0]);
        }
        if (!alive) { group = null; next = life.t + every[0] + r() * (every[1] - every[0]); }
      },
    });
  }
  // Something that comes up to breathe and goes down again (a sea turtle, a loon, an otter, a gator's eyes).
  surfacer(name, { area, every = [60, 240], stay = [8, 25], when = 'always', depth = 0.4, swim = 0.4, scale = 1, still = false, bird = false } = {}) {
    const k = bird ? this.kind('bird', name, 1) : this.kind('swim', name, 1);
    const spec = bird ? BIRDS[name] : SWIMMERS[name];
    const r = rng(name.length * 31 + 7);
    let t0 = -1, next = 15 + r() * 60, x = 0, z = 0, dir = 0, len = 10;
    return this.add({
      update: (life) => {
        if (t0 < 0) { if (Fauna.active(when, life) && life.t > next) { t0 = life.t; x = lerp(area[0][0], area[0][1], r()); z = lerp(area[1][0], area[1][1], r()); dir = r() * TAU; len = stay[0] + r() * (stay[1] - stay[0]); this.ctx.addRing(x, z, 0.03); } else return; }
        const a = (life.t - t0) / len;
        if (a > 1) { t0 = -1; next = life.t + every[0] + r() * (every[1] - every[0]); this.ctx.addRing(x, z, 0.03); return; }
        if (!still) { x += Math.sin(dir) * swim * life.dt; z += Math.cos(dir) * swim * life.dt; dir += Math.sin(life.t * 0.2) * 0.1 * life.dt; }
        const up = smooth(0, 0.08, a) * smooth(1, 0.92, a);
        const y = this.ctx.level - depth * (1 - up) - (bird ? -spec.L * 0.05 : spec.r * 0.55);
        if (r() < life.dt * 0.4) this.ctx.addRing(x, z, 0.008);
        if (bird) this.put(k, x, y, z, dir, 0, 0, scale, [0, 0, 1, 0]);
        else this.put(k, x, y, z, dir, 0, 0, scale, [life.t * 2, 0.15, 0.05, life.t * 1.5]);
      },
    });
  }
  // Fish swimming under clear water (koi, rays, sharks, trout): wandering slowly, rising to the assistant's rings.
  school(name, { n = 8, area, depth = [0.4, 1.5], speed = 0.5, when = 'always', scale = 1 } = {}) {
    const k = this.kind('swim', name, n);
    const r = rng(n * 13 + name.length);
    const fish = Array.from({ length: n }, (_, i) => ({ x: lerp(area[0][0], area[0][1], r()), z: lerp(area[1][0], area[1][1], r()), d: lerp(depth[0], depth[1], r()), dir: r() * TAU, turn: 0, ph: r() * TAU, sp: speed * (0.6 + r() * 0.8), sc: scale * (0.7 + r() * 0.6) }));
    return this.add({
      update: (life) => {
        if (!Fauna.active(when, life)) return;
        const dt = Math.min(life.dt, 0.05);
        for (const f of fish) {
          if (r() < dt * 0.3) f.turn = (r() - 0.5) * 1.2;
          f.dir += f.turn * dt;
          const nx = f.x + Math.sin(f.dir) * f.sp * dt, nz = f.z + Math.cos(f.dir) * f.sp * dt;
          if (nx < area[0][0] || nx > area[0][1] || nz < area[1][0] || nz > area[1][1] || this.ctx.heightAt(nx, nz) > this.ctx.level - 0.25) f.dir += Math.PI * dt * 3; else { f.x = nx; f.z = nz; }
          const floor = this.ctx.heightAt(f.x, f.z);
          const y = Math.max(this.ctx.level - f.d, floor + 0.15);
          f.ph += dt * (3 + f.sp * 4);
          this.put(k, f.x, y, f.z, f.dir, 0, 0, f.sc, [f.ph, 0.7, 0, f.ph]);
        }
      },
    });
  }

  // Birds sitting still on a perch (a snag, a post, a rock), turning their heads; one leaves now and then and returns.
  perch(name, { spots, when = 'day', scale = 1 } = {}) {
    const k = this.kind('bird', name, spots.length);
    const r = rng(spots.length * 71 + name.length);
    const birds = spots.map((s) => ({ ...s, look: 0, want: 0, away: 0, ph: r() * TAU }));
    return this.add({
      update: (life) => {
        if (!Fauna.active(when, life)) return;
        for (const b of birds) {
          if (b.away > life.t) continue;
          if (r() < life.dt * 0.004) { b.away = life.t + 30 + r() * 90; continue; }
          if (r() < life.dt * 0.3) b.want = (r() - 0.5) * 1.6;
          b.look += (b.want - b.look) * Math.min(1, life.dt * 6);
          this.put(k, b.x, b.y, b.z, (b.yaw ?? 3.14) + b.look, 0, 0, scale, [0, 0, 1, 1], [-0.1, 0, 0, 0]);
        }
      },
    });
  }

  // A fox mousing in the snow: trots a little, stops, listens with its head cocked, then leaps high and dives in.
  pouncer(name = 'fox', { area, when = 'notnight', scale = 1 } = {}) {
    const k = this.kind('beast', name, 1);
    const spec = BEASTS[name];
    const r = rng(29);
    const f = { x: lerp(area[0][0], area[0][1], 0.5), z: lerp(area[1][0], area[1][1], 0.5), dir: r() * TAU, state: 'trot', until: 4, ph: 0, leap: 0 };
    return this.add({
      update: (life) => {
        if (!Fauna.active(when, life)) return;
        const dt = Math.min(life.dt, 0.05);
        let y = this.ctx.heightAt(f.x, f.z), walk = 0, down = 0, pitch = 0;
        if (life.t > f.until) {
          f.state = f.state === 'trot' ? 'listen' : f.state === 'listen' ? 'leap' : 'trot';
          f.until = life.t + (f.state === 'trot' ? 4 + r() * 8 : f.state === 'listen' ? 2 + r() * 4 : 0.9);
          if (f.state === 'trot') f.dir += (r() - 0.5) * 2;
        }
        if (f.state === 'trot') {
          const nx = f.x + Math.sin(f.dir) * 1.6 * dt, nz = f.z + Math.cos(f.dir) * 1.6 * dt;
          if (nx < area[0][0] || nx > area[0][1] || nz < area[1][0] || nz > area[1][1]) f.dir += Math.PI * dt * 2; else { f.x = nx; f.z = nz; }
          walk = 1; f.ph += dt * spec.gait * 4;
        } else if (f.state === 'listen') { down = 0.45 + 0.1 * Math.sin(life.t * 3); }
        else {
          const a = 1 - (f.until - life.t) / 0.9;
          f.x += Math.sin(f.dir) * 1.5 * dt; f.z += Math.cos(f.dir) * 1.5 * dt;
          y += Math.sin(a * Math.PI) * 0.9;
          pitch = (a < 0.5 ? -0.9 : 1.2) * Math.sin(a * Math.PI);
          if (a > 0.92 && !f.landed) { f.landed = 1; this.burst(f.x + Math.sin(f.dir) * 0.4, y, f.z + Math.cos(f.dir) * 0.4, { n: 50, speed: 1.2, up: 1.6, size: 0.06, life: 1.2, color: [0.9, 0.92, 0.95] }); }
          if (a < 0.5) f.landed = 0;
          down = a > 0.6 ? 1 : 0;
        }
        this.put(k, f.x, y, f.z, f.dir, pitch, 0, scale, [f.ph, walk, down, life.t]);
      },
    });
  }

  // Snow falling round you: big slow flakes, more some hours and days than others (amount(life) from 0 to 1).
  snowfall({ amount, radius = 40, height = 25 } = {}) {
    const r = rng(17);
    this.field((life, P) => {
      const a = amount(life);
      if (a <= 0) return;
      const n = Math.floor(a * 90 * Math.min(life.dt, 0.05) * 20);
      for (let i = 0; i < n; i++) {
        const rr = 2 + Math.sqrt(r()) * radius, th = (r() - 0.5) * 2.4;
        P.list.push({ x: Math.sin(th) * rr, y: this.ctx.heightAt(0, 0) + 2 + r() * height, z: Math.cos(th) * rr, vx: 0, vy: -0.9 - r() * 0.5, vz: 0, born: life.t, life: 30, size: 0.03 + r() * 0.04, color: [0.92, 0.94, 0.97], lit: true, drag: 0,
          flow: (p, l) => { p.x += (Math.sin(l.t * 0.7 + p.size * 300) * 0.35 + 0.4) * l.dt; p.y += p.vy * l.dt; p.z += Math.cos(l.t * 0.5 + p.size * 200) * 0.25 * l.dt; if (p.y < this.ctx.heightAt(p.x, p.z)) p.life = 0; } });
      }
    });
  }

  // A herd: comes in from far off along a path, does its thing (drinks, grazes), and walks off; or just grazes about.
  // mode 'visit': in along the path, stay, back out; 'cross': along the path and gone; 'graze': about a spot.
  // file: walk in single file this many metres apart (a caravan).
  herd(name, { n = 6, path, spot, linger = [60, 180], every = [200, 600], when = 'day', mode = 'visit', area, speed, scale = 1, spread = 6, dust = null, spray = false, eyes = false, file = 0 } = {}) {
    const k = this.kind('beast', name, n);
    const spec = BEASTS[name];
    const r = rng(n * 19 + name.length);
    const sp = speed ?? 1.2 * spec.gait;
    const mem = Array.from({ length: n }, (_, i) => ({ off: file ? [Math.sin(i * 1.3) * 0.3, -i * file] : [(r() - 0.5) * spread, (r() - 0.5) * spread * 1.4], ph: r() * TAU, sc: scale * (0.85 + r() * 0.3) * (i === 0 ? 1.1 : 1), down: 0, i, lag: r() * 4 }));
    let state = mode === 'graze' ? 'graze' : 'away', t0 = 0, next = 10 + r() * 40, until = 0, first = true;
    const pos = (kk) => { const i = Math.min(path.length - 2, Math.floor(kk * (path.length - 1))); const f = kk * (path.length - 1) - i; return [lerp(path[i][0], path[i + 1][0], f), lerp(path[i][1], path[i + 1][1], f)]; };
    const plen = path ? path.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0) : 0;
    return this.add({
      update: (life) => {
        const on = Fauna.active(when, life);
        const dt = Math.min(life.dt, 0.05);
        // when the scene opens, a herd that is about may already be at the water
        if (first) { first = false; if (state === 'away' && mode !== 'cross' && on && r() < 0.65) { state = 'stay'; until = life.t + linger[0] + r() * (linger[1] - linger[0]); } }
        if (state === 'away') { if (on && life.t > next) { state = 'in'; t0 = life.t; } else return; }
        let lead, walk = 0, dir = 0;
        if (state === 'in' || state === 'out') {
          const dur = plen / sp;
          const kk = clamp((life.t - t0) / dur, 0, 1);
          const p0 = pos(state === 'in' ? kk : 1 - kk), p1 = pos(clamp(state === 'in' ? kk + 0.01 : 1 - kk - 0.01, 0, 1));
          lead = p0; dir = Math.atan2(p1[0] - p0[0], p1[1] - p0[1]); walk = 1;
          if (kk >= 1) {
            if (state === 'in' && mode !== 'cross') { state = 'stay'; until = life.t + linger[0] + r() * (linger[1] - linger[0]); }
            else { state = 'away'; next = life.t + every[0] + r() * (every[1] - every[0]); return; }
            t0 = life.t;
          }
        } else if (state === 'stay') {
          lead = path[path.length - 1]; walk = 0;
          if (life.t > until || !on) { state = 'out'; t0 = life.t; }
        } else { lead = spot ?? [0, 100]; }
        for (const m of mem) {
          let x = lead[0] + m.off[0] * Math.cos(dir) + m.off[1] * Math.sin(dir), z = lead[1] - m.off[0] * Math.sin(dir) + m.off[1] * Math.cos(dir);
          if (state === 'stay' || state === 'graze') {
            // each animal wanders a little on its own: a step, a stop, head down to drink or graze, head up to look
            m.wx = m.wx ?? 0; m.wz = m.wz ?? 0;
            if (r() < dt * 0.15) { m.gx = (r() - 0.5) * 4; m.gz = (r() - 0.5) * 4; }
            const gx = m.gx ?? 0, gz = m.gz ?? 0, d = Math.hypot(gx - m.wx, gz - m.wz);
            m.walk = d > 0.1 ? 0.5 : 0;
            if (d > 0.1) { m.wx += (gx - m.wx) / d * sp * 0.4 * dt; m.wz += (gz - m.wz) / d * sp * 0.4 * dt; m.dir = Math.atan2(gx - m.wx, gz - m.wz); }
            x += m.wx; z += m.wz;
            if (r() < dt * 0.2) m.wantDown = r() < 0.7 ? 1 : 0;
            m.down = lerp(m.down, m.walk ? 0.1 : (m.wantDown ?? 0), dt * 1.5);
            m.ph += dt * spec.gait * 4 * (m.walk ? 1 : 0);
            if (state === 'stay' && mode === 'visit' && m.down > 0.8 && r() < dt * 0.3) this.ctx.addRing(x + Math.sin(m.dir ?? dir) * spec.B * 0.7, z + Math.cos(m.dir ?? dir) * spec.B * 0.7, 0.008);
          } else { m.ph += dt * spec.gait * 4 * walk; m.down = lerp(m.down, 0, dt); m.dir = dir; m.walk = walk; }
          // on the ground, wading in the shallows, or walking on top where the water is frozen
          const y = Math.max(this.ctx.heightAt(x, z), this.ctx.level - (this.ctx.iceAt?.(x, z) ? 0 : spec.H * 0.35));
          const fd = m.dir ?? dir, hx = x + Math.sin(fd) * spec.B * 0.75 * m.sc, hz = z + Math.cos(fd) * spec.B * 0.75 * m.sc;
          // dust kicked up by walking feet, caught in the light
          if (dust && (m.walk ?? walk) > 0.3 && this.r() < dt * 3) this.burst(x, y + 0.1, z, { n: 3, speed: 0.4, up: 0.35, size: 0.9 * m.sc * spec.H / 1.5, life: 3.5, color: dust, drag: 1.2, rise: 0.08, spread: 1 });
          // an elephant's trunkful of water thrown over its back
          if (spray && state === 'stay' && m.down > 0.6 && this.r() < dt * 0.06) this.burst(hx, y + spec.H * 0.4 * m.sc, hz, { n: 60, speed: 0.8, up: 4.5, size: 0.09, life: 1.6, color: [0.6, 0.55, 0.45], spread: 0.6 });
          // eyes shining in the dark when something faces you
          if (eyes && life.sun[1] < -0.12) {
            const P = this.ensureParticles();
            for (const sd of [-1, 1]) P.list.push({ x: hx + Math.cos(fd) * sd * 0.06 * spec.head / 0.4, y: y + spec.H * 0.92 * m.sc - (m.down ?? 0) * spec.H * 0.6, z: hz - Math.sin(fd) * sd * 0.06, vx: 0, vy: 0, vz: 0, born: life.t, life: dt * 1.6 + 0.001, size: 0.08, color: [0.75, 0.85, 0.45], lit: false, glow: () => (Math.cos(fd) < -0.2 ? 0.6 : 0.08), flow: () => {} });
          }
          this.put(k, x, y, z, fd, 0, 0, m.sc, [m.ph + m.i, m.walk ?? walk, m.down, life.t + m.i]);
        }
      },
    });
  }
}
