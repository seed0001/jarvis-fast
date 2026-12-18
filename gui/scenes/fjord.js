// Scene 5: the Northern Fjord. Reine, Lofoten, Norway (67.9° N): steep peaks straight out of the sea, red fishing
// cabins (rorbuer) on stilts along the shore, snow down to the water, looking north up the fjord, so the aurora hangs
// over it on dark nights. In midwinter the real polar night: the sun never rises, only a few hours of blue twilight.
const between = (a, b) => (life) => (a < b ? life.hour >= a && life.hour < b : life.hour >= a || life.hour < b);

export const fjord = {
  id: 'fjord',
  name: 'The Northern Fjord',
  place: { lat: 67.93, lon: 13.09, heading: 10 },
  eye: [0, 5.5, 0], // on the rock point (ground about 3.8 m above the sea)
  pitch: -0.04,
  goldSun: 0.3,
  water: { level: 0, waves: 0.06, freq: 0.7, count: 16, clarity: 0.8, foam: 0.25, shore: 0.5, caustic: 0.3, far: 1500, chop: 1.1, deep: [0.002, 0.012, 0.016], scatter: [0.01, 0.05, 0.05], dir: 20 },
  air: { fog: 0.00005, fogHeight: 900, haze: 0.3, turbid: 0.8 },
  clouds: { cover: 0.48, vary: 0.5, kind: 1, base: 900, top: 2600, cirrus: 0.5, wind: [2.0, 0.6] },
  sky: { limit: 6.8, dark: 1.2, milky: 0.055, twinkle: 1.0, aurora: 1.0 },
  rings: { speak: [0, 90], hear: [6, 40] },
  shadowBox: { x: 0, z: 60, r: 90 },
  async build(ctx) {
    const T = ctx.THREE;
    const { fbm, ridged } = ctx.noise(68);
    const sm = ctx.smooth;
    // the fjord's line: a channel winding north, a kilometre wide, walled by peaks
    const mid = (z) => 140 * Math.sin(z * 0.0009) + 60 * Math.sin(z * 0.0023 + 1);
    const width = (z) => 380 + 260 * sm(0, 4000, z) + 120 * Math.sin(z * 0.0013);
    const height = (x, z) => {
      const r = Math.hypot(x, z);
      const off = Math.abs(x - mid(z)) - width(z) * 0.5;
      let h = -18 + 0.6 * fbm(x * 0.02, z * 0.02, 3);
      // the rocky shore you stand on, and the shore running along each side
      h += 20 * sm(-60, 20, off);
      h += 20.5 * sm(28, 6, z + 8 * fbm(x * 0.03, 0.5, 2)) * sm(-80, -40, off + 300); // the point of rock you stand on
      h += 1.5 * Math.exp(-(x * x + z * z) / (2 * 14 * 14));
      // the peaks: sheer walls out of the water, sharp ridges and summits 400-900 m
      const wall = sm(0, 420, off);
      h += wall * (480 + 420 * fbm(x * 0.0007, z * 0.0007, 3)) * Math.pow(ridged(x * 0.0011, z * 0.0011, 6), 1.15);
      h += 140 * sm(40, 300, off) * (ridged(x * 0.004, z * 0.004, 4) - 0.4);
      return h;
    };
    await ctx.terrain({
      height,
      layers: ['snow_field_aerial', 'dark_rock', 'coast_land_rocks_01', 'aerial_grass_rock'],
      scales: [0.06, 0.08, 0.3, 0.1],
      tints: [[1.55, 1.56, 1.5], [1.5, 1.55, 1.7], [1, 1, 1.05], [0.8, 0.85, 0.8]],
      snowLayer: 0,
      rMax: 30000,
      segA: 820, segR: 620,
      weights: (x, z, h, slope) => {
        const rock = sm(0.5, 0.7, slope + 0.25 * (ridged(x * 0.003, z * 0.003, 3) - 0.5));
        const shore = sm(2.2, 0.3, h) * (1 - rock);
        const grass = sm(0.5, 0.7, fbm(x * 0.01, z * 0.01, 3) + 0.5) * sm(1.5, 4, h) * sm(60, 20, h) * (1 - rock) * 0.6;
        return [Math.max(0, 1 - rock - shore - grass), rock, shore, grass];
      },
    });
    // the red rorbu cabins on stilts along the shore, a white one, their windows lit after dark
    const red = new T.MeshStandardMaterial({ color: 0x8e1d1a, roughness: 0.85 });
    const white = new T.MeshStandardMaterial({ color: 0xe9e6de, roughness: 0.8 });
    const roof = new T.MeshStandardMaterial({ color: 0x24262a, roughness: 0.9 });
    const wood = new T.MeshStandardMaterial({ color: 0x3a3028, roughness: 0.95 });
    const glow = new T.MeshStandardMaterial({ color: 0x111111, emissive: new T.Color(1.0, 0.72, 0.38), emissiveIntensity: 0 });
    // along the right-hand shore (the stilts in the water's edge), and a row on the far left shore
    const cabins = [[-1, 120], [-1, 135], [-1, 152], [-1, 166], [1, 240], [1, 258], [1, 274]].map(([side, z]) => [mid(z) + side * (width(z) / 2 - 4), z, side > 0 ? -Math.PI / 2 : Math.PI / 2]);
    cabins.forEach(([x, z, rot], i) => {
      const g = new T.Group();
      const w = 6, d = 9, hgt = 3.4;
      const body = new T.Mesh(new T.BoxGeometry(w, hgt, d), i === 3 ? white : red);
      body.position.y = 1.6 + hgt / 2;
      const ridge = new T.Shape([new T.Vector2(-w / 2 - 0.3, 0), new T.Vector2(w / 2 + 0.3, 0), new T.Vector2(0, 2.4)]);
      const rf = new T.Mesh(new T.ExtrudeGeometry(ridge, { depth: d + 0.6, bevelEnabled: false }), roof);
      rf.position.set(0, 1.6 + hgt, -d / 2 - 0.3);
      g.add(body, rf);
      for (let sx = -1; sx <= 1; sx += 2) for (let sz = -1; sz <= 1; sz += 1) {
        const st = new T.Mesh(new T.CylinderGeometry(0.15, 0.15, 6, 6), wood);
        st.position.set(sx * (w / 2 - 0.3), -1.4, sz * (d / 2 - 0.3));
        g.add(st);
      }
      for (let k = -1; k <= 1; k += 2) {
        const win = new T.Mesh(new T.PlaneGeometry(0.9, 1.0), glow);
        win.position.set(k * 1.4, 1.6 + hgt * 0.55, -d / 2 - 0.01);
        win.rotation.y = Math.PI;
        g.add(win);
      }
      g.position.set(x, 0, z);
      g.rotation.y = rot; // the gable end with its windows faces the water
      g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      ctx.world.add(g);
    });
    ctx.onUpdate((life) => { glow.emissiveIntensity = life.sun[1] < 0.02 ? 3.5 : 0; });
    await ctx.scatter('coast_rocks_05', ctx.spots({ count: 30, rMin: 8, rMax: 120, seed: 4, where: (x, z, h) => h > -1.5 && h < 2 }), { scale: [0.5, 1.6], sink: 0.4, snow: 0.7 });
    ctx.spruces(ctx.spots({ count: 120, rMin: 30, rMax: 600, seed: 6, where: (x, z, h) => h > 3 && h < 80 }), { height: 9, snow: 0.8 });

    const F = ctx.fauna;
    F.pod('orca', { n: 5, from: [-300, 0, 520], to: [300, 0, 380], speed: 4.5, every: [500, 1400], leap: 0.05, when: 'always' });
    F.soar('seaeagle', { n: 2, center: [120, 160, 600], radius: 90 });
    F.surfacer('eider', { area: [[-40, 40], [45, 110]], every: [40, 120], stay: [60, 200], depth: 0, swim: 0.3, bird: true });
    F.surfacer('puffin', { area: [[-30, 50], [60, 140]], every: [30, 90], stay: [40, 120], depth: 0, swim: 0.4, bird: true, when: 'day' });
    F.flock('gull', { n: 7, center: [0, 18, 120], box: [120, 10, 80], speed: 8, when: 'day' });
    F.herd('reindeer', { n: 6, mode: 'graze', spot: [-70, 14], spread: 12, when: 'notnight' });
  },
};
