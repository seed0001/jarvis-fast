// The brain itself, for Mind / Brain (pages/mind-brain.js): a solid, lit, three-dimensional brain drawn on the graphics
// card, in whatever colours it is handed (the page hands it the theme's).
//   - The shape: two halves of the cerebrum (each a blend of frontal, parietal, occipital and temporal lobes, with the
//     fissure between frontal and temporal cut in), the cerebellum and the stem. Each is a ball of triangles pushed out
//     to the shape's surface.
//   - The folds: one winding field of numbers filling the space the brain sits in (FIELD). Where it crosses zero the
//     surface is cut inward: a sulcus. The picture works the folds out again for every pixel, so they stay sharp however
//     close the brain is.
//   - The regions: the space is cut into small cells (a jittered grid; a point belongs to the nearest cell centre).
//     Each cell is given to one group of memories, so a group owns a patch of cortex with a drawn border.
//   - The memories: points of light sitting on the surface, hidden when the brain is in front of them.
// Everything the picture works out per pixel, this file can also work out in plain numbers (fieldAt, reliefAt, cellAt),
// which is how the page knows where a memory is on screen and which patch it is in.
// window.BrainGL: geometry() (made once, kept), project(view, x, y, z), create(canvas) -> the drawer, or null when the
// graphics card can't (the page then draws a plainer brain itself).
(() => {
  const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // ---- numbers the picture and this file share ----
  const NV = 128, SPAN = 2.3, FREQ = 5.4; // the field: NV cubed numbers over a cube SPAN wide, centred on the brain; FREQ folds per unit
  const A = 0.042, WV = 0.2, WF = 0.11, PLUMP = 0.01; // how deep a sulcus is; how wide, for the shape and for the shading
  const FOL = 95; // the cerebellum's fine leaves, per unit of height
  const CELL = 0.16, GX = 16, GY = 16, GZ = 8, OX = -1.28, OY = -1.36, OZ = -0.16; // the cells
  const CENTRE = [-0.06, -0.13, 0], DIST = 8; // what the camera looks at, and from how far
  const LIFT = 0.007; // how far above the surface a memory sits

  // ---- smooth noise (Perlin's improved noise) ----
  function perlin(seed) {
    const rand = seeded(seed), p = new Uint8Array(512), base = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [base[i], base[j]] = [base[j], base[i]]; }
    for (let i = 0; i < 512; i++) p[i] = base[i & 255];
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10), lerp = (t, a, b) => a + t * (b - a);
    const grad = (h, x, y, z) => { const k = h & 15, u = k < 8 ? x : y, v = k < 4 ? y : k === 12 || k === 14 ? x : z; return ((k & 1) ? -u : u) + ((k & 2) ? -v : v); };
    return (x, y, z) => {
      const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
      x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
      const u = fade(x), v = fade(y), w = fade(z);
      const a = p[X] + Y, aa = p[a] + Z, ab = p[a + 1] + Z, b = p[X + 1] + Y, ba = p[b] + Z, bb = p[b + 1] + Z;
      return lerp(w, lerp(v, lerp(u, grad(p[aa], x, y, z), grad(p[ba], x - 1, y, z)), lerp(u, grad(p[ab], x, y - 1, z), grad(p[bb], x - 1, y - 1, z))),
        lerp(v, lerp(u, grad(p[aa + 1], x, y, z - 1), grad(p[ba + 1], x - 1, y, z - 1)), lerp(u, grad(p[ab + 1], x, y - 1, z - 1), grad(p[bb + 1], x - 1, y - 1, z - 1))));
    };
  }

  // ---- the field the folds come from: winding bands, bent by a slower noise so no two folds run alike ----
  let FIELD = null;
  function field() {
    if (FIELD) return FIELD;
    const n = perlin(1337), out = new Float32Array(NV * NV * NV);
    let i = 0;
    for (let z = 0; z < NV; z++) for (let y = 0; y < NV; y++) for (let x = 0; x < NV; x++) {
      const px = ((x + 0.5) / NV - 0.5) * SPAN * FREQ, py = ((y + 0.5) / NV - 0.5) * SPAN * FREQ, pz = ((z + 0.5) / NV - 0.5) * SPAN * FREQ;
      const wx = n(px * 0.42 + 11.3, py * 0.42 + 4.1, pz * 0.42 + 7.7), wy = n(px * 0.42 + 37.9, py * 0.42 + 19.2, pz * 0.42 + 2.6), wz = n(px * 0.42 + 71.4, py * 0.42 + 53.8, pz * 0.42 + 29.1);
      out[i++] = n(px + 1.1 * wx, py + 1.1 * wy, pz + 1.1 * wz) * 1.9;
    }
    FIELD = out;
    return out;
  }
  // the field at a point, blended between the eight numbers round it exactly as the graphics card blends them
  function fieldAt(x, y, z) {
    const f = field();
    const u = clamp((x / SPAN + 0.5) * NV - 0.5, 0, NV - 1.001), v = clamp((y / SPAN + 0.5) * NV - 0.5, 0, NV - 1.001), w = clamp((z / SPAN + 0.5) * NV - 0.5, 0, NV - 1.001);
    const x0 = Math.floor(u), y0 = Math.floor(v), z0 = Math.floor(w), fx = u - x0, fy = v - y0, fz = w - z0;
    const at = (a, b, c) => f[a + NV * (b + NV * c)];
    const c00 = at(x0, y0, z0) * (1 - fx) + at(x0 + 1, y0, z0) * fx, c10 = at(x0, y0 + 1, z0) * (1 - fx) + at(x0 + 1, y0 + 1, z0) * fx;
    const c01 = at(x0, y0, z0 + 1) * (1 - fx) + at(x0 + 1, y0, z0 + 1) * fx, c11 = at(x0, y0 + 1, z0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1, z0 + 1) * fx;
    return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
  }
  // how far the surface is pushed along its normal at a point of the smooth shape (the shape's own, wider, folds)
  function reliefAt(x, y, z, part) {
    const g = fieldAt(x, y, z);
    if (part === 0) { const m = sstep(0.03, 0.12, Math.abs(z)); return m * (-A * Math.exp(-(g * g) / (WV * WV)) + PLUMP * sstep(0, 0.6, Math.abs(g))); }
    if (part === 1) { const s = Math.sin(y * FOL + 4 * g + x * 6); return -0.012 * (0.5 - 0.5 * s) ** 2; }
    return 0;
  }

  // ---- the smooth shape: where a point is inside (negative) or outside (positive) each part ----
  const ell = (x, y, z, cx, cy, cz, rx, ry, rz) => (Math.hypot((x - cx) / rx, (y - cy) / ry, (z - cz) / rz) - 1) * Math.min(rx, ry, rz);
  const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
  const smax = (a, b, k) => -smin(-a, -b, k);
  function capsule(x, y, z, ax, ay, az, bx, by, bz, ra, rb) {
    const dx = bx - ax, dy = by - ay, dz = bz - az, t = clamp(((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz), 0, 1);
    return Math.hypot(x - ax - dx * t, y - ay - dy * t, z - az - dz * t) - (ra + (rb - ra) * t);
  }
  const SHAPES = [
    // one half of the cerebrum (the right one; the left is its mirror)
    { part: 0, level: 6, centre: [0, -0.02, 0.36], f(x, y, z) {
      let d = ell(x, y, z, 0.44, 0.15, 0.35, 0.56, 0.47, 0.36); // frontal lobe
      d = smin(d, ell(x, y, z, -0.12, 0.2, 0.37, 0.72, 0.55, 0.4), 0.1); // parietal lobe, over the top
      d = smin(d, ell(x, y, z, -0.67, -0.03, 0.31, 0.36, 0.4, 0.31), 0.1); // occipital lobe, at the back
      d = smin(d, ell(x, y, z, 0.03, -0.39, 0.5, 0.53, 0.22, 0.26), 0.07); // temporal lobe, low on the side
      d = smax(d, 0.034 - capsule(x, y, z, 0.6, -0.2, 0.6, -0.22, 0.02, 0.78, 0.0, 0.0), 0.05); // the fissure above the temporal lobe
      return smax(d, 0.022 - z, 0.03); // flat where the two halves face each other
    } },
    { part: 1, level: 5, centre: [-0.56, -0.5, 0], f(x, y, z) { // the cerebellum, both sides
      const a = Math.abs(z);
      return smin(ell(x, y, a, -0.56, -0.5, 0.26, 0.33, 0.23, 0.3), ell(x, y, z, -0.52, -0.5, 0, 0.26, 0.19, 0.2), 0.05);
    } },
    { part: 2, level: 4, centre: [-0.27, -0.68, 0], f(x, y, z) { // the stem, with the bulge of the pons at its top
      return smin(capsule(x, y, z, -0.2, -0.36, 0, -0.36, -1.03, 0, 0.125, 0.078), ell(x, y, z, -0.13, -0.5, 0, 0.15, 0.15, 0.17), 0.05);
    } },
  ];

  // a ball of triangles: an icosahedron, each face split in four `level` times
  function ball(level) {
    const t = (1 + Math.sqrt(5)) / 2;
    let verts = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
      .map((v) => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; });
    let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (let l = 0; l < level; l++) {
      const mids = new Map(), next = [];
      const mid = (a, b) => {
        const key = a < b ? a * 1e7 + b : b * 1e7 + a;
        let m = mids.get(key);
        if (m === undefined) { const x = verts[a][0] + verts[b][0], y = verts[a][1] + verts[b][1], z = verts[a][2] + verts[b][2], n = Math.hypot(x, y, z); m = verts.push([x / n, y / n, z / n]) - 1; mids.set(key, m); }
        return m;
      };
      for (const [a, b, c] of faces) { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
      faces = next;
    }
    return { verts, faces };
  }

  // ---- the cells: which one a point is in (its nearest jittered centre), the same sum the picture does ----
  let JIT = null;
  function jitter() {
    if (JIT) return JIT;
    const rand = seeded(4242), out = new Uint8Array(GX * GY * GZ * 4);
    for (let i = 0; i < GX * GY * GZ; i++) { out[i * 4] = 40 + Math.floor(rand() * 176); out[i * 4 + 1] = 40 + Math.floor(rand() * 176); out[i * 4 + 2] = 40 + Math.floor(rand() * 176); out[i * 4 + 3] = 255; }
    JIT = out;
    return out;
  }
  function cellAt(x, y, z) {
    const j = jitter(), qx = (x - OX) / CELL, qy = (y - OY) / CELL, qz = (Math.abs(z) - OZ) / CELL;
    const ix = Math.floor(qx), iy = Math.floor(qy), iz = Math.floor(qz), fx = qx - ix, fy = qy - iy, fz = qz - iz;
    let best = 1e9, cell = 0;
    for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const cx = clamp(ix + a, 0, GX - 1), cy = clamp(iy + b, 0, GY - 1), cz = clamp(iz + c, 0, GZ - 1), k = (cx + GX * (cy + GY * cz)) * 4;
      const rx = a + j[k] / 255 - fx, ry = b + j[k + 1] / 255 - fy, rz = c + j[k + 2] / 255 - fz, d = rx * rx + ry * ry + rz * rz;
      if (d < best) { best = d; cell = k / 4; }
    }
    return cell;
  }
  // where a point of the flat side view falls along a curve that fills the square and never jumps (Hilbert's): points
  // close along the curve are close in the brain, so a run of cells along it is one compact patch
  function hilbert(n, x, y) {
    let d = 0;
    for (let s = n >> 1; s > 0; s >>= 1) {
      const rx = (x & s) > 0 ? 1 : 0, ry = (y & s) > 0 ? 1 : 0;
      d += s * s * ((3 * rx) ^ ry);
      if (!ry) { if (rx) { x = s - 1 - x; y = s - 1 - y; } const t = x; x = y; y = t; }
    }
    return d;
  }

  // ---- everything made once: the triangles, and the places on the surface a memory can sit ----
  let GEO = null;
  function geometry() {
    if (GEO) return GEO;
    field(); jitter();
    const vert = [], index = [], tris = []; // tris: [a, b, c, part] in vertex numbers, for scattering places
    for (const shape of SHAPES) {
      const { verts, faces } = ball(shape.level), [cx, cy, cz] = shape.centre, f = shape.f;
      const P = verts.map(([dx, dy, dz]) => {
        let lo = 0, hi = 1.7;
        for (let k = 0; k < 20; k++) { const m = (lo + hi) / 2; if (f(cx + dx * m, cy + dy * m, cz + dz * m) < 0) lo = m; else hi = m; }
        const r = (lo + hi) / 2, x = cx + dx * r, y = cy + dy * r, z = cz + dz * r, e = 0.004;
        const nx = f(x + e, y, z) - f(x - e, y, z), ny = f(x, y + e, z) - f(x, y - e, z), nz = f(x, y, z + e) - f(x, y, z - e), l = Math.hypot(nx, ny, nz) || 1;
        return [x, y, z, nx / l, ny / l, nz / l];
      });
      for (const mirror of shape.part === 0 ? [1, -1] : [1]) {
        const base = vert.length / 7;
        for (const p of P) vert.push(p[0], p[1], p[2] * mirror, p[3], p[4], p[5] * mirror, shape.part);
        for (const [a, b, c] of faces) {
          if (mirror === 1) index.push(base + a, base + b, base + c); else index.push(base + a, base + c, base + b);
          tris.push(base + a, base + b, base + c, shape.part);
        }
      }
    }
    const V = new Float32Array(vert), I = new Uint32Array(index);

    // places for memories: scattered evenly over the outside (not the faces between the halves, not the stem's hidden top)
    const rand = seeded(20261218), T = tris.length / 4, cum = new Float64Array(T);
    let total = 0;
    for (let t = 0; t < T; t++) {
      const a = tris[t * 4] * 7, b = tris[t * 4 + 1] * 7, c = tris[t * 4 + 2] * 7;
      const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
      total += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      cum[t] = total;
    }
    const WANT = 90000, pos = [], nor = [], cell = [], hil = [], part = [];
    for (let k = 0; k < WANT; k++) {
      const pick = rand() * total;
      let lo = 0, hi = T - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < pick) lo = m + 1; else hi = m; }
      const a = tris[lo * 4] * 7, b = tris[lo * 4 + 1] * 7, c = tris[lo * 4 + 2] * 7, pt = tris[lo * 4 + 3];
      let u = rand(), v = rand();
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const w = 1 - u - v, mixv = (o) => V[a + o] * w + V[b + o] * u + V[c + o] * v;
      const x = mixv(0), y = mixv(1), z = mixv(2);
      let nx = mixv(3), ny = mixv(4), nz = mixv(5);
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      if (pt === 0 && (Math.abs(z) < 0.09 || ny < -0.8)) continue; // between the halves, or facing straight down
      if (pt === 2 && y > -0.56) continue;
      if (pt === 1 && ny > 0.55) continue; // the cerebellum's top is under the cerebrum
      const h = reliefAt(x, y, z, pt) + LIFT;
      pos.push(x + nx * h, y + ny * h, z + nz * h); nor.push(nx, ny, nz); part.push(pt);
      cell.push(cellAt(x, y, z));
      hil.push(hilbert(1024, clamp(Math.floor((x - OX) / (GX * CELL) * 1024), 0, 1023), clamp(Math.floor((y - OY) / (GY * CELL) * 1024), 0, 1023)));
    }
    const n = part.length;
    // the cells that have surface in them, in order along the curve, each with how much surface (how many places)
    const count = new Map(), sum = new Map();
    for (let i = 0; i < n; i++) {
      count.set(cell[i], (count.get(cell[i]) ?? 0) + 1);
      const s = sum.get(cell[i]) ?? sum.set(cell[i], [0, 0]).get(cell[i]); s[0] += pos[i * 3]; s[1] += pos[i * 3 + 1];
    }
    const cells = [...count].map(([id, places]) => {
      const [sx, sy] = sum.get(id), mx = sx / places, my = sy / places;
      return { id, places, order: hilbert(16, clamp(Math.floor((mx - OX) / (GX * CELL) * 16), 0, 15), clamp(Math.floor((my - OY) / (GY * CELL) * 16), 0, 15)) * 1000 + Math.round(my * 100) };
    }).sort((a, b) => a.order - b.order);
    GEO = { V, I, n, pos: new Float32Array(pos), nor: new Float32Array(nor), part: new Uint8Array(part), cell: new Uint16Array(cell), hil: new Uint32Array(hil), cells };
    return GEO;
  }

  // ---- the camera, in plain numbers (the picture does the same sum) ----
  // view: { r: the turn, nine numbers by rows; cx, cy: where the brain's middle is on screen; s: pixels per unit }
  function project(view, x, y, z, out) {
    const r = view.r, px = x - CENTRE[0], py = y - CENTRE[1], pz = z - CENTRE[2];
    const vx = r[0] * px + r[1] * py + r[2] * pz, vy = r[3] * px + r[4] * py + r[5] * pz, vz = r[6] * px + r[7] * py + r[8] * pz, w = (DIST - vz) / DIST;
    out[0] = view.cx + (vx * view.s) / w; out[1] = view.cy - (vy * view.s) / w; out[2] = vz;
    return out;
  }
  function turn(yaw, pitch) {
    const ca = Math.cos(yaw), sa = Math.sin(yaw), cb = Math.cos(pitch), sb = Math.sin(pitch);
    return [ca, 0, sa, sa * sb, cb, -ca * sb, -sa * cb, sb, ca * cb];
  }

  // ---- the picture ----
  const COMMON = `#version 300 es
precision highp float; precision highp sampler3D; precision highp int;
uniform sampler3D uField;
uniform mat3 uTurn; uniform vec2 uScale, uOff;
const vec3 CENTRE = vec3(${CENTRE.map((v) => v.toFixed(3)).join(', ')});
float field(vec3 p) { return texture(uField, p / ${SPAN.toFixed(2)} + 0.5).r; }
float relief(vec3 p, float part, float wide) {
  float g = field(p);
  if (part < 0.5) { float m = smoothstep(0.03, 0.12, abs(p.z)); return m * (-${A} * exp(-(g * g) / (wide * wide)) + ${PLUMP} * smoothstep(0.0, 0.6, abs(g))); }
  if (part < 1.5) { float s = sin(p.y * ${FOL.toFixed(1)} + 4.0 * g + p.x * 6.0); float k = 0.5 - 0.5 * s; return -0.012 * k * k; }
  return 0.0;
}
vec4 place(vec3 p) {
  vec3 v = uTurn * (p - CENTRE); float w = (${DIST.toFixed(1)} - v.z) / ${DIST.toFixed(1)};
  return vec4(v.x * uScale.x + uOff.x * w, v.y * uScale.y + uOff.y * w, -v.z * 0.4 * w, w);
}
`;
  const BRAIN_VS = `${COMMON}
layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNor; layout(location = 2) in float aPart;
out vec3 vBase; out vec3 vNor; out float vPart;
void main() {
  vBase = aPos; vNor = aNor; vPart = aPart;
  gl_Position = place(aPos + aNor * relief(aPos, aPart, ${WV}));
}`;
  const BRAIN_FS = `${COMMON}
uniform sampler3D uCells; uniform sampler2D uGroups;
uniform int uLit; uniform float uHush, uGlow, uTime;
uniform vec3 uInk, uInk2, uAccent;
in vec3 vBase; in vec3 vNor; in float vPart;
out vec4 o;
void main() {
  vec3 n0 = normalize(vNor), p = vBase;
  // the folds, worked out here for this pixel: the height just beside it both ways gives the true slope
  vec3 t1 = normalize(cross(n0, abs(n0.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), t2 = cross(n0, t1);
  float e = 0.014, h0 = relief(p, vPart, ${WF}), h1 = relief(p + t1 * e, vPart, ${WF}), h2 = relief(p + t2 * e, vPart, ${WF});
  vec3 n = normalize(n0 - ((h1 - h0) / e) * t1 - ((h2 - h0) / e) * t2);
  float deep = clamp(-h0 / ${A}, 0.0, 1.0); // how far down a fold this pixel is
  if (vPart > 0.5) deep = clamp(-h0 / 0.012, 0.0, 1.0);
  if (vPart > 1.5) deep = 0.12 * (0.5 + 0.5 * sin(p.z * 150.0 + p.x * 40.0));

  // which cell, and how near its edge
  vec3 q = (vec3(p.x, p.y, abs(p.z)) - vec3(${OX}, ${OY}, ${OZ})) / ${CELL};
  ivec3 ic = ivec3(floor(q)); vec3 f = fract(q);
  float d1 = 1e9, d2 = 1e9; ivec3 c1 = ic, c2 = ic;
  for (int c = -1; c <= 1; c++) for (int b = -1; b <= 1; b++) for (int a = -1; a <= 1; a++) {
    ivec3 cc = clamp(ic + ivec3(a, b, c), ivec3(0), ivec3(${GX - 1}, ${GY - 1}, ${GZ - 1}));
    vec3 r = vec3(float(a), float(b), float(c)) + texelFetch(uCells, cc, 0).rgb - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; c2 = c1; d1 = d; c1 = cc; } else if (d < d2) { d2 = d; c2 = cc; }
  }
  int g1 = int(texelFetch(uCells, c1, 0).a * 255.0 + 0.5), g2 = int(texelFetch(uCells, c2, 0).a * 255.0 + 0.5);
  float px = max(length(vec3(fwidth(q.x), fwidth(q.y), fwidth(q.z))), 1e-5);
  float edge = (sqrt(d2) - sqrt(d1)) * 0.5 / px; // pixels from the cell's edge
  float cellLine = 1.0 - smoothstep(0.2, 1.1, edge);
  float border = g1 != g2 ? 1.0 - smoothstep(0.5, 1.5, edge) : 0.0;

  // A hologram: nothing is solid. What shows is the outline (where the surface turns away from the eye), the folds
  // as lines of light, the hairline web of the cells, the borders between regions, and a band of light passing up.
  vec3 tint = g1 < 64 ? texelFetch(uGroups, ivec2(g1, 0), 0).rgb : uInk;
  bool lit = uLit >= 0 && (g1 == uLit);
  vec3 N = normalize(uTurn * n), N0 = normalize(uTurn * n0);
  float rim = pow(1.0 - abs(N0.z), 2.4), glint = pow(1.0 - abs(N.z), 3.0);
  float fold = smoothstep(0.45, 0.98, deep);
  float scan = pow(0.5 + 0.5 * sin(gl_FragCoord.y * 1.4 - uTime * 2.4), 8.0);
  float band = exp(-pow((p.y - (fract(uTime * 0.07) * 2.9 - 1.5)) / 0.045, 2.0));
  float a = 0.022 + rim * 0.42 + glint * 0.1 + fold * 0.3 + cellLine * 0.085 + border * 0.6 + scan * 0.02 + band * (0.07 + 0.5 * fold + 0.35 * cellLine + 0.3 * rim);
  vec3 col = mix(uInk, tint, 0.92);
  col = mix(col, uInk2, clamp(rim * 0.25 + border * 0.5 + band * 0.5, 0.0, 1.0));
  if (uLit >= 0) {
    if (lit) { a += 0.13 + 0.04 * sin(uTime * 2.2) + fold * 0.2; col = mix(col, uAccent, 0.55); }
    else a *= 0.4;
    if (g2 == uLit && !lit) { a += border * 0.5; col = mix(col, uAccent, border); }
  }
  a *= 1.0 - 0.45 * uHush;
  if (!gl_FrontFacing) a *= 0.32; // the far wall, seen through the near one
  a = clamp(a * uGlow, 0.0, 1.0);
  o = vec4(col * a, a);
}`;
  const POINT_VS = `${COMMON}
layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNor; layout(location = 2) in vec4 aData; layout(location = 3) in float aState;
uniform float uPx, uTime, uHits, uHalo, uGas, uZoom; uniform int uLit; uniform vec3 uLow, uHigh, uHot; uniform sampler2D uGroups;
out vec4 vCol; out float vCore;
void main() {
  // aData: size, weight, group, a number of its own. aState: 0 as it is, 1 found by the search, 2 the one open, 3 beside the one open, 4 new, 5 in use this moment
  float depth = (uTurn * (aPos - CENTRE)).z, face = mix(0.5, 1.0, smoothstep(-1.1, 1.0, depth)); // further off: fainter
  gl_Position = place(aPos);
  float wgt = aData.y, size = aData.x, a = 0.3 + 0.7 * wgt * wgt; vec3 col = mix(texelFetch(uGroups, ivec2(int(aData.z + 0.5), 0), 0).rgb, uHigh, wgt * wgt * wgt * 0.7);
  bool mine = uLit < 0 || int(aData.z + 0.5) == uLit;
  if (!mine) { a *= 0.22; size *= 0.8; }
  if (uHits > 0.5 && aState < 0.5) { a *= 0.16; size *= 0.8; }
  if (aState > 0.5 && aState < 1.5) { col = uHot; a = 1.0; size = size * 1.5 + 2.5 + 1.2 * sin(uTime * 3.0 + aData.w * 6.28); }
  if (aState > 1.5 && aState < 2.5) { col = uHot; a = 1.0; size = size * 1.6 + 5.0; }
  if (aState > 2.5 && aState < 3.5) { col = uHot; a = 0.95; size = size * 1.25 + 1.5; }
  if (aState > 4.5) { col = uHot; a = 1.0; size = size * 1.8 + 5.0 + 2.5 * sin(uTime * 9.0 + aData.w * 6.28); }
  else if (aState > 3.5) { a = min(1.0, a + 0.3); size *= 1.0 + 0.45 * (0.5 + 0.5 * sin(uTime * 2.4 + aData.w * 6.28)); }
  a *= 0.82 + 0.18 * sin(uTime * 0.9 + aData.w * 6.28);
  vCol = vec4(col, a * face); vCore = (aState > 0.5 && aState < 3.5) || aState > 4.5 ? 1.0 : wgt * wgt;
  gl_PointSize = max(size * uPx * mix(0.75, 1.0, face), 1.0);
  if (uHalo > 0.5) {
    // the gas thins as you fly in, so close up it is stars with a little haze, not fog
    gl_PointSize = min((14.0 + size * 5.0) * uPx * mix(0.75, 1.0, face), 220.0);
    vCol.a = uGas * (0.35 + wgt) * face * (mine ? 1.0 : 0.25) / (1.0 + 0.25 * uZoom) * (aState > 4.5 ? 1.6 : 1.0);
    if (uHits > 0.5 && aState < 0.5) vCol.a *= 0.2;
  }
}`;
  // the web: hairlines between memories that belong together, and the signals running along them
  const LINE_VS = `${COMMON}
layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aInfo;
out vec3 vInfo;
void main() { vInfo = aInfo; gl_Position = place(aPos); }`;
  const LINE_FS = `#version 300 es
precision highp float;
uniform float uTime, uHits, uBase, uLive; uniform int uLit; uniform vec3 uFact, uHot; uniform vec3 uKinds[8];
uniform sampler2D uGroups; uniform sampler2D uFire;
in vec3 vInfo; // how far along its thread (0 to 1); the thread's number; its group (+100: a fact's thread, +200: a fork)
out vec4 o;
void main() {
  float along = vInfo.x, z = vInfo.z; bool fork = z > 199.5; if (fork) z -= 200.0; bool fact = z > 99.5; int g = int(z + 0.5);
  // A thread rests, dim, until what it joins is really used: the time that happened, and what kind of use it was, are in
  // uFire. Then a signal leaves one end and runs to the other with a fading tail, and the whole thread glows and dies down.
  vec2 f = texelFetch(uFire, ivec2(int(vInfo.y + 0.5) % 4096, int(vInfo.y + 0.5) / 4096), 0).rg;
  float age = uTime - f.r, signal = 0.0, glow = 0.0;
  if (age >= 0.0 && age < 6.0) {
    float at = age * 1.15, d = along - at;
    signal = d > 0.0 ? exp(-d * d / 0.0005) : exp(d * 5.0) * smoothstep(6.0, 3.0, age);
    glow = exp(-age * 0.9) * 0.45 * (0.75 + 0.25 * sin(age * 40.0 + along * 30.0)); // it flickers as it dies
  }
  vec3 base = fact || uLive > 0.5 ? uFact : texelFetch(uGroups, ivec2(min(g, 63), 0), 0).rgb;
  float a = uBase * (fork ? 0.55 : 1.0) + signal * 0.95 + glow;
  // a bolt of the moment: its group number is how far down the branching it is; each level is dimmer
  if (uLive > 0.5) a *= z < 0.5 ? 0.8 : z < 1.5 ? 0.6 : z < 2.5 ? 0.4 : 0.26;
  else if (uLit >= 0 && g != uLit && !fact) a *= 0.3;
  a *= 1.0 - 0.6 * uHits;
  vec3 col = mix(base, uKinds[int(f.g + 0.5)], clamp(signal + glow * 1.6, 0.0, 1.0));
  col = mix(col, uHot, clamp(signal * signal * 0.8, 0.0, 1.0)); // the head of the signal burns white
  a = clamp(a, 0.0, 1.0);
  o = vec4(col * a, a);
}`;
  const POINT_FS = `#version 300 es
precision highp float;
uniform float uAdd, uHalo;
in vec4 vCol; in float vCore;
out vec4 o;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0; float r = dot(c, c);
  if (r > 1.0) discard;
  if (uHalo > 0.5) { // the gas: a wide, faint glow round every memory, so where they crowd it builds into cloud
    float g = exp(-r * 4.5) - 0.011; float ga = vCol.a * max(g, 0.0);
    o = vec4(vCol.rgb * ga, ga); return;
  }
  float core = 1.0 - smoothstep(0.1, 0.34, r), halo = (1.0 - r) * (1.0 - r);
  float a = vCol.a * mix(halo * 0.55 + core, core * 0.9 + halo * 0.25, 1.0 - uAdd);
  vec3 col = mix(vCol.rgb, mix(vCol.rgb, vec3(1.0), 0.75 * uAdd), core * vCore);
  o = vec4(col * a, a);
}`;

  function create(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl) return null;
    const geo = geometry();
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const program = (vs, fs) => {
      const p = gl.createProgram(); gl.attachShader(p, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
      return { p, u };
    };
    let brain, points, lines;
    try { brain = program(BRAIN_VS, BRAIN_FS); points = program(POINT_VS, POINT_FS); lines = program(LINE_VS, LINE_FS); } catch (err) { console.error('brain: the picture could not be built', err); return null; }

    // the field, the cells, the groups' colours
    const tex3 = (unit, w, h, d, internal, format, type, data, filter) => {
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_3D, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage3D(gl.TEXTURE_3D, 0, internal, w, h, d, 0, format, type, data);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, filter);
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, side, filter === gl.LINEAR ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE);
      return t;
    };
    const fieldTex = tex3(0, NV, NV, NV, gl.R16F, gl.RED, gl.FLOAT, field(), gl.LINEAR);
    const cellData = new Uint8Array(jitter());
    const cellTex = tex3(1, GX, GY, GZ, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cellData, gl.NEAREST);
    const groupData = new Uint8Array(64 * 4), groupTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, groupTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 64, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, groupData);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    // the brain's triangles
    const vaoBrain = gl.createVertexArray(); gl.bindVertexArray(vaoBrain);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, geo.V, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.I, gl.STATIC_DRAW);

    // the memories
    const vaoPts = gl.createVertexArray(); gl.bindVertexArray(vaoPts);
    const pb = gl.createBuffer(), sb = gl.createBuffer();
    let nPoints = 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 40, 24);
    gl.bindBuffer(gl.ARRAY_BUFFER, sb);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.UNSIGNED_BYTE, false, 1, 0);
    // the web
    const vaoLines = gl.createVertexArray(); gl.bindVertexArray(vaoLines);
    const lb = gl.createBuffer();
    let nLine = 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, lb);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    // the threads made for the moment, between the memories in use right now
    const vaoLive = gl.createVertexArray(); gl.bindVertexArray(vaoLive);
    const vb2 = gl.createBuffer();
    let nLive = 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, vb2);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindVertexArray(null);
    // when each thread last fired, and what for: two numbers a thread (seconds, kind); never fired is long ago
    const FIRE_W = 4096, FIRE_H = 2, fireData = new Float32Array(FIRE_W * FIRE_H * 2).fill(-1e6);
    const fireTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, fireTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, FIRE_W, FIRE_H, 0, gl.RG, gl.FLOAT, fireData);
    let fireDirty = false;

    let look = null;
    const rgb = (c) => c ?? [0, 0, 0];
    return {
      // look: colours as [r, g, b] 0..1 (ink, ink2, accent for the brain; wire, hot for the web; low, high, hot for the
      // memories) and amounts (glow: how strong the brain is; wireBase: how strong a resting hairline is; add: 1 when
      // light adds up, on a dark theme, 0 when it is ink on a light one)
      setLook(l) { look = l; },
      // the web: six numbers a point (place; how far along its thread, the thread's number, its group), two points a piece of line
      setLinks(data) { nLine = data.length / 6; gl.bindBuffer(gl.ARRAY_BUFFER, lb); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); },
      // the threads of the moment, in the same form; they show only while they fire
      setLive(data) { nLive = data.length / 6; gl.bindBuffer(gl.ARRAY_BUFFER, vb2); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); },
      // thread number `id` fires at time t (seconds, the same clock draw() is given), for a use of kind `kind` (0 to 7)
      fire(id, t, kind) { if (id < 0 || id >= FIRE_W * FIRE_H) return; fireData[id * 2] = t; fireData[id * 2 + 1] = kind; fireDirty = true; },
      threads: FIRE_W * FIRE_H,
      // which group each cell belongs to (255: none), by cell number
      setCells(owner) { for (let i = 0; i < GX * GY * GZ; i++) cellData[i * 4 + 3] = owner[i]; gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, cellTex); gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, GX, GY, GZ, gl.RGBA, gl.UNSIGNED_BYTE, cellData); },
      // each group's tint, [r, g, b] 0..1
      setGroups(tints) { tints.forEach((t, i) => { groupData[i * 4] = t[0] * 255; groupData[i * 4 + 1] = t[1] * 255; groupData[i * 4 + 2] = t[2] * 255; groupData[i * 4 + 3] = 255; }); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, groupTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 1, gl.RGBA, gl.UNSIGNED_BYTE, groupData); },
      // the memories: ten numbers each (place, normal, size, weight, group, its own number), and one state each
      setPoints(data, state) { nPoints = state.length; gl.bindBuffer(gl.ARRAY_BUFFER, pb); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, sb); gl.bufferData(gl.ARRAY_BUFFER, state, gl.DYNAMIC_DRAW); },
      setStates(state) { gl.bindBuffer(gl.ARRAY_BUFFER, sb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, state); },
      // view as project() takes it, plus w, h (the canvas in CSS pixels) and dpr; lit: the group lit (-1 none); hits: a search is showing; t: seconds
      draw(view, { lit = -1, hits = false, t = 0 } = {}) {
        if (!look) return;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        // nothing hides anything: the brain is see-through, so every layer is laid over the last
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.enable(gl.BLEND);
        if (look.add) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const r = view.r, turnCols = [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]];
        const scale = [(2 * view.s) / view.w, (2 * view.s) / view.h], off = [(2 * view.cx) / view.w - 1, 1 - (2 * view.cy) / view.h];
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, fieldTex);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, cellTex);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, groupTex);

        let u = brain.u;
        gl.useProgram(brain.p);
        gl.uniform1i(u.uField, 0); gl.uniform1i(u.uCells, 1); gl.uniform1i(u.uGroups, 2);
        gl.uniformMatrix3fv(u.uTurn, false, turnCols); gl.uniform2fv(u.uScale, scale); gl.uniform2fv(u.uOff, off);
        gl.uniform1i(u.uLit, lit); gl.uniform1f(u.uHush, hits ? 1 : 0); gl.uniform1f(u.uTime, t);
        gl.uniform1f(u.uGlow, look.glow);
        gl.uniform3fv(u.uInk, rgb(look.ink)); gl.uniform3fv(u.uInk2, rgb(look.ink2)); gl.uniform3fv(u.uAccent, rgb(look.accent));
        if (look.shell) { gl.bindVertexArray(vaoBrain); gl.drawElements(gl.TRIANGLES, geo.I.length, gl.UNSIGNED_INT, 0); }

        if (nLine || nLive) {
          u = lines.u;
          gl.useProgram(lines.p);
          gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, fireTex);
          if (fireDirty) { gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FIRE_W, FIRE_H, gl.RG, gl.FLOAT, fireData); fireDirty = false; }
          gl.uniform1i(u.uGroups, 2); gl.uniform1i(u.uFire, 3);
          gl.uniformMatrix3fv(u.uTurn, false, turnCols); gl.uniform2fv(u.uScale, scale); gl.uniform2fv(u.uOff, off);
          gl.uniform1f(u.uTime, t); gl.uniform1f(u.uHits, hits ? 1 : 0); gl.uniform1i(u.uLit, lit);
          gl.uniform3fv(u.uFact, rgb(look.fact)); gl.uniform3fv(u.uHot, rgb(look.hot));
          gl.uniform3fv(u['uKinds[0]'] ?? u.uKinds, new Float32Array((look.kinds ?? []).flat()));
          if (nLine && look.web) { gl.uniform1f(u.uBase, look.wireBase); gl.uniform1f(u.uLive, 0); gl.bindVertexArray(vaoLines); gl.drawArrays(gl.LINES, 0, nLine); }
          if (nLive) { gl.uniform1f(u.uBase, 0); gl.uniform1f(u.uLive, 1); gl.bindVertexArray(vaoLive); gl.drawArrays(gl.LINES, 0, nLive); }
        }

        if (nPoints) {
          u = points.u;
          gl.useProgram(points.p);
          gl.uniform1i(u.uField, 0); gl.uniform1i(u.uGroups, 2);
          gl.uniformMatrix3fv(u.uTurn, false, turnCols); gl.uniform2fv(u.uScale, scale); gl.uniform2fv(u.uOff, off);
          gl.uniform1f(u.uPx, view.dpr * view.grow); gl.uniform1f(u.uTime, t); gl.uniform1f(u.uHits, hits ? 1 : 0); gl.uniform1i(u.uLit, lit);
          gl.uniform3fv(u.uLow, rgb(look.low)); gl.uniform3fv(u.uHigh, rgb(look.high)); gl.uniform3fv(u.uHot, rgb(look.hot)); gl.uniform1f(u.uAdd, look.add);
          gl.uniform1f(u.uGas, look.gas ?? 0); gl.uniform1f(u.uZoom, view.zoom ?? 1);
          gl.bindVertexArray(vaoPts);
          if (look.gas) { gl.uniform1f(u.uHalo, 1); gl.drawArrays(gl.POINTS, 0, nPoints); }
          gl.uniform1f(u.uHalo, 0); gl.drawArrays(gl.POINTS, 0, nPoints);
        }
        gl.bindVertexArray(null);
      },
      lost: () => gl.isContextLost(),
      dispose() { for (const b of [vb, ib, pb, sb, lb]) gl.deleteBuffer(b); for (const t of [fieldTex, cellTex, groupTex]) gl.deleteTexture(t); for (const p of [brain, points, lines]) gl.deleteProgram(p.p); for (const v of [vaoBrain, vaoPts, vaoLines]) gl.deleteVertexArray(v); },
    };
  }

  window.BrainGL = { geometry, project, turn, create, cellCount: GX * GY * GZ };
})();
