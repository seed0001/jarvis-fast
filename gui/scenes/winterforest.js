// Scene 4: the Winter Forest. Rocky Mountain National Park, Colorado (40.3° N): a half-frozen mountain lake, open dark
// water near the shore where you stand and ice beyond it, spruce and fir forest heavy with snow climbing to the tree
// line, and the high peaks behind, looking west-southwest so the summits take the pink alpenglow at sunrise.
// Snow falls on the grey days (the same days the sky clouds over), snow slides off branches, spindrift blows off the
// summits, the elk cross the ice, a fox hunts mice in the snow, wolves pass along the far shore at night.
const between = (a, b) => (life) => (a < b ? life.hour >= a && life.hour < b : life.hour >= a || life.hour < b);
const dayCloud = (date) => ((Math.sin(Math.floor(date / 86400000) * 12.9898) * 43758.5453) % 1 + 1) % 1; // as the engine's

const ICE = [0, 215, 210, 150]; // the ice sheet: centre x, z and half-widths; the shore water nearer than z 77 is open

export const winterforest = {
  id: 'winterforest',
  name: 'The Winter Forest',
  place: { lat: 40.31, lon: -105.64, heading: 255 },
  eye: [0, 8.45, 0], // on a bank 6.7 m above the lake
  pitch: -0.07,
  goldSun: 0.25, // keep the real pink of the low sun on the snow
  water: { level: 0, waves: 0.03, freq: 1.0, count: 12, clarity: 0.9, foam: 0, shore: 0.25, caustic: 0.4, far: 600, chop: 1.3, deep: [0.002, 0.008, 0.012], scatter: [0.01, 0.03, 0.04], dir: -20, ice: ICE },
  air: { fog: 0.000032, fogHeight: 1400, haze: 0.25, turbid: 0.9, mist: (l) => (l.hour > 5.5 && l.hour < 9.5 ? 0.35 : 0.0), mistTop: 4 },
  clouds: { cover: 0.5, vary: 0.6, kind: 1, base: 1400, top: 3400, cirrus: 0.5, wind: [1.6, 0.4] },
  sky: { limit: 6.8, dark: 1.15, milky: 0.06, twinkle: 0.9 },
  rings: { speak: [0, 58], hear: [4, 30] },
  shadowBox: { x: 0, z: 70, r: 110 },
  async build(ctx) {
    const T = ctx.THREE;
    const { fbm, ridged } = ctx.noise(40);
    const sm = ctx.smooth;
    const PX = -900, PZ = 5600; // the main peak, a little right of straight ahead
    // the lake: its near shore 11 m in front of you, the far shore 300 m off
    const lakeE = (x, z) => Math.hypot(x / 200, (z - 158) / 146);
    const height = (x, z) => {
      const r = Math.hypot(x, z);
      let h = 1.25 + 0.35 * fbm(x * 0.05, z * 0.05, 3);
      // the lake: a basin with a shelving shore, the shore under your feet a strip of snow and stones; a wooded point
      // runs out into the water on the left
      const e = lakeE(x, z);
      h -= (9 * sm(1.12, 0.3, e) + 0.4 * sm(1.25, 1.0, e)) * sm(3, 13 + 5 * fbm(x * 0.03, 1.7, 2), z);
      h += 11.5 * Math.pow(Math.exp(-(((x - 44) / 24) ** 2 + ((z - 100) / 44) ** 2)), 0.6) * (0.85 + 0.3 * fbm(x * 0.05, z * 0.05, 2));
      // the bank you stand on
      h += 5.4 * Math.exp(-(x * x + z * z) / (2 * 10 * 10));
      // forested moraines round the lake, then the valley walls, then the high peaks
      h += 22 * sm(140, 520, r) * (0.55 + fbm(x * 0.004, z * 0.004, 4)) * sm(1.15, 1.6, e);
      h += 520 * sm(500, 2600, r) * (0.45 + 0.55 * fbm(x * 0.0006, z * 0.0006, 4));
      h += 1050 * Math.pow(ridged(x * 0.00028, z * 0.00028, 6), 1.3) * sm(1600, 5200, r);
      // couloirs and ribs carved down the high faces
      h += 140 * (ridged(x * 0.0021, z * 0.0021, 4) - 0.5) * sm(1800, 4500, r);
      const pd = Math.hypot(x - PX, z - PZ);
      h += 1000 * Math.pow(Math.max(0, 1 - pd / 3000), 1.5) * (0.75 + 0.5 * ridged(x * 0.0012, z * 0.0012, 5));
      return h;
    };
    await ctx.terrain({
      height,
      layers: ['snow_field_aerial', 'forest_ground_04', 'rock_face', 'river_small_rocks'],
      scales: [0.06, 0.3, 0.05, 0.4],
      tints: [[1.55, 1.56, 1.5], [0.16, 0.26, 0.2], [0.4, 0.55, 0.88], [0.9, 0.95, 1.0]], // grey granite, not brown
      snowLayer: 0,
      rMax: 40000,
      segA: 1000, segR: 700,
      weights: (x, z, h, slope) => {
        // grey rock only on faces too steep to hold snow; the forest dark up to the tree line; bare wet stones along
        // the open water's edge; snow over everything else
        // dark rock ribs and bands down the high faces between the snow gullies
        const rib = ridged(x * 0.0028, z * 0.0028, 3) - 0.5;
        const rock = sm(0.46, 0.64, slope + 0.3 * rib * sm(200, 600, h) + 0.1 * fbm(x * 0.002, z * 0.002, 3)) * sm(80, 250, h);
        const forest = sm(20, 50, h) * sm(720, 600, h + 80 * fbm(x * 0.003, z * 0.003, 3)) * sm(0.3, 0.6, fbm(x * 0.0025, z * 0.0025, 4) + 0.55) * (1 - rock) * 0.85;
        const stones = sm(0.6, 0.05, h) * (z < 100 ? 1 : 0) * (1 - rock);
        return [Math.max(0, 1 - rock - forest - stones), forest, rock, stones];
      },
    });
    ctx.iceAt = (x, z) => Math.hypot((x - ICE[0]) / ICE[2], (z - ICE[1]) / ICE[3]) < 0.92;

    // the forest: spruce and fir close round the lake and up the slopes to the tree line, every tier white with snow
    const dry = (x, z, h) => h > 0.9 && Math.hypot(x, z) > 16; // on land, and not on the bank in front of you
    const near = ctx.spots({ count: 1100, rMin: 14, rMax: 480, seed: 3, where: dry });
    const mid = ctx.spots({ count: 22000, rMin: 380, rMax: 2200, span: 120, seed: 5, where: (x, z, h) => h > 2 && h < 700 + 60 * fbm(x * 0.003, z * 0.003, 3) && fbm(x * 0.0025, z * 0.0025, 4) > -0.1 });
    ctx.spruces(near, { height: 17, snow: 0.85 });
    ctx.spruces(mid, { height: 20, snow: 0.6, shadow: false, variants: 3, far: true });
    // EZ-Tree pines on the point, a few saplings and a fallen log by the water
    await ctx.trees('Pine Medium', [{ x: 38, z: 88 }, { x: 50, z: 104 }, { x: 33, z: 76 }, { x: 46, z: 118 }], { height: 16, snow: 0.85, wind: 0.3 });
    await ctx.scatter('fir_sapling', ctx.spots({ count: 60, rMin: 12, rMax: 140, seed: 7, where: (x, z, h) => h > 0.9 }), { scale: [1, 2.2], wind: 0.3, snow: 0.8 });
    await ctx.scatter('dead_tree_trunk', [{ x: -9, z: 13, rot: 0.25, scale: 1.6 }, { x: 30, z: 70, rot: 2.1, scale: 2.2 }], { sink: 0.05, snow: 0.8 });
    await ctx.scatter('boulder_01', ctx.spots({ count: 30, rMin: 9, rMax: 120, seed: 9, where: (x, z, h) => h > -0.3 && h < 2.5 }), { scale: [0.6, 2.2], sink: 0.3, snow: 0.85, tint: 0x9a9894 });
    await ctx.scatter('rock_moss_set_01', [{ x: -12, z: 17, scale: 1.4 }, { x: 10, z: 18, scale: 1.1 }], { sink: 0.2, snow: 0.8 });

    // a dead snag on the point for the eagle: a grey bare trunk with broken branch stubs
    const snag = { x: 30, z: 82, h: 11 };
    {
      const g0 = ctx.heightAt(snag.x, snag.z);
      const bark = await ctx.material('pine_bark', { repeat: 1 });
      bark.color = new T.Color(0.62, 0.6, 0.58);
      const parts = [new T.CylinderGeometry(0.09, 0.3, snag.h, 9, 6).translate(0, snag.h / 2, 0)];
      for (let i = 0; i < 6; i++) {
        const y = snag.h * (0.35 + i * 0.1), a = i * 2.3, L = 0.6 + (i % 3) * 0.4;
        parts.push(new T.CylinderGeometry(0.02, 0.05, L, 5).rotateZ(Math.PI / 2 - 0.4).translate(L / 2, 0, 0).rotateY(a).translate(0, y, 0));
      }
      const BGU = await import('three/addons/utils/BufferGeometryUtils.js');
      const m = new T.Mesh(BGU.mergeGeometries(parts), bark);
      m.position.set(snag.x, g0 - 0.2, snag.z);
      m.castShadow = true; m.receiveShadow = true;
      ctx.world.add(m);
      snag.top = g0 - 0.2 + snag.h;
    }

    const F = ctx.fauna;
    // elk crossing the frozen lake in a line, morning and late afternoon
    F.herd('elk', { n: 8, mode: 'cross', path: [[420, 330], [200, 250], [0, 215], [-200, 240], [-420, 320]], file: 5, speed: 1.4, every: [400, 1100], when: (l) => between(7, 10.5)(l) || between(15, 17.5)(l) });
    // mule deer browsing out on the wooded point
    F.herd('muledeer', { n: 4, mode: 'graze', spot: [44, 100], spread: 8, when: 'notnight' });
    // the fox mousing in the snow at the root of the point
    F.pouncer('fox', { area: [[30, 46], [64, 80]], when: 'notnight' });
    // a snowshoe hare by the saplings on the bank
    F.herd('hare', { n: 1, mode: 'graze', spot: [-8, 17], spread: 3, when: (l) => l.sun[1] < 0.25 });
    // a moose wading the open water now and then, along the right-hand shallows
    F.herd('moose', { n: 1, path: [[-260, 60], [-170, 40], [-95, 30], [-62, 27]], spread: 1, linger: [200, 400], every: [900, 2200], when: between(6.5, 18) });
    // wolves trotting along the far shore under the moon
    F.herd('wolf', { n: 5, mode: 'cross', path: [[-420, 380], [-200, 335], [0, 322], [200, 335], [420, 390]], file: 3.5, speed: 2.2, every: [600, 1500], when: 'night', eyes: true });
    F.flock('raven', { n: 3, center: [0, 35, 200], box: [200, 18, 140], speed: 9, when: 'day' });
    F.soar('raven', { n: 2, center: [-120, 140, 600], radius: 80 });
    F.perch('eagle', { spots: [{ x: snag.x, y: snag.top + 0.02, z: snag.z, yaw: Math.PI * 0.8 }], when: 'day' });
    F.soar('eagle', { n: 1, center: [120, 220, 900], radius: 140 });
    F.perch('owl', { spots: [{ x: 38, y: ctx.heightAt(38, 88) + 10, z: 88, yaw: Math.PI * 0.9 }], when: (l) => l.sun[1] < 0.05 });
    // snow: falling on the grey days, sliding off the branches, blowing off the summits in the wind
    F.snowfall({ amount: (l) => sm(0.72, 0.9, dayCloud(l.date)) * (0.55 + 0.45 * Math.sin(l.hour * 0.7 + 1.3)) });
    const rr = ctx.rng(11);
    F.field((life) => {
      if (rr() > life.dt * 0.12) return;
      const s = near[Math.floor(rr() * Math.min(near.length, 200))];
      if (!s) return;
      const y = ctx.heightAt(s.x, s.z) + 4 + rr() * 8;
      F.burst(s.x + (rr() - 0.5) * 2, y, s.z + (rr() - 0.5) * 2, { n: 70, speed: 0.5, up: 0.1, size: 0.07, life: 2.4, color: [0.93, 0.95, 0.98], drag: 1.4, spread: 1 });
    });
    const summits = ctx.spots({ count: 300, rMin: 2500, rMax: 9000, seed: 13, where: (x, z, h) => h > 1100 });
    F.field((life, P) => {
      if (!summits.length) return;
      const gust = Math.max(0, Math.sin(life.t * 0.05) * 0.7 + Math.sin(life.t * 0.13) * 0.5);
      for (let i = 0; i < gust * 2; i++) {
        const c = summits[Math.floor(rr() * summits.length)];
        P.list.push({ x: c.x, y: ctx.heightAt(c.x, c.z) + 10, z: c.z, vx: 14 + rr() * 10, vy: 2, vz: -4 * rr(), born: life.t, life: 7 + rr() * 5, size: 18 + rr() * 22, color: [0.9, 0.92, 0.96], lit: true, op: 0.22, drag: 0.15, rise: 0.3, grow: 3.5 });
      }
    });
  },
};
