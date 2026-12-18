// Scene 1: the Terrace. A fluted marble column on a stone terrace above the open sea, headlands either side.
// The column and the terrace are drawn in the composite shader (real marble and stone scans); the rocks below, and the
// animals, by three.js. The sky is yours: Gardendale's latitude, looking west-south-west so the sunsets are in view.
export const terrace = {
  id: 'terrace',
  name: 'The Terrace',
  place: { lat: 33.7, lon: -86.81, heading: 250 },
  eye: [0, 1.7, 0],
  water: { level: -4, waves: 1, freq: 0.155, count: 38, clarity: 0.35, foam: 1, shore: 0.8, far: 7000, deep: [0.0035, 0.013, 0.024], scatter: [0.012, 0.07, 0.062], dir: -90 },
  air: { fog: 0.00026, fogHeight: 400, haze: 0.3, turbid: 1 },
  clouds: { cover: 0.42, vary: 0.35, kind: 1, base: 1400, top: 3400, cirrus: 0.6, wind: [1, 0.35] },
  sky: { limit: 6.0, dark: 0.6, milky: 0.03, twinkle: 1 },
  terrace: true,
  hills: true,
  rings: { speak: [-2, 50], hear: [5, 30] },
  shadowBox: { x: 0, z: 14, r: 26 },
  async build(ctx) {
    const L = ctx.level;
    // tide-pool rocks below the terrace, wet where the swell reaches
    // (coast_rocks_05 is a 4 m cluster; a few, low in the water, near the foot of the terrace)
    const rocks = [
      { x: 8.5, z: 11, scale: 1.3 }, { x: 12.5, z: 14.5, scale: 1.8 }, { x: 5.5, z: 15, scale: 0.9 }, { x: 16, z: 19, scale: 2.2 },
      { x: -7.5, z: 11.5, scale: 1.1 }, { x: -11.5, z: 15, scale: 1.6 }, { x: -16, z: 18, scale: 2.0 }, { x: -3.5, z: 17, scale: 0.7 },
    ];
    await ctx.scatter('coast_rocks_05', rocks.map((r) => ({ ...r, y: L - 0.55 * r.scale })), { shadow: true });

    const F = ctx.fauna;
    // gulls wheeling over the water, and one asleep on the terrace at night
    F.flock('gull', { n: 9, center: [0, 16, 90], box: [170, 14, 120], speed: 8, when: 'notnight' });
    const gulls = F.kind('bird', 'gull', 9);
    F.add({ update: (life) => { if (life.sun[1] < -0.08) F.put(gulls, -2.6, 0.34, 6.85, 2.6, 0, 0, 1, [0, 0, 1, 1], [0.35, 0, 0, 0]); } });
    // white doves that come down onto the terrace, peck about, and go
    F.ground('dove', { n: 5, area: [[-3.2, 0.6], [4.6, 6.8]], y: 0, when: 'day', from: [-10, 9, 30], every: [30, 140], stay: [40, 140] });
    // cranes crossing in a V, morning and evening
    F.flock('crane', { mode: 'cross', n: 11, from: [-500, 80, 520], to: [500, 110, 760], speed: 13, vform: true, when: 'twilight', every: [240, 900] });
    // a murmuration far off at sunset
    F.flock('starling', { n: 320, murmur: true, center: [160, 70, 780], box: [320, 70, 220], speed: 12, when: 'dusk' });
    // pelicans gliding low over the swell in a line
    F.flock('pelican', { mode: 'cross', n: 5, from: [320, L + 3, 110], to: [-320, L + 3.6, 170], speed: 9, vform: true, when: 'day', every: [200, 700] });
    // sea life
    F.flyingFish({ area: [[-160, 160], [60, 320]], every: [25, 110] });
    F.surfacer('turtle', { area: [[-26, 26], [18, 48]], every: [100, 320], stay: [10, 26], depth: 0.5, swim: 0.35 });
    F.jumpers('fish', { area: [[-40, 40], [20, 90]], every: [10, 50] });
    F.pod('dolphin', { n: 6, from: [280, 0, 430], to: [-280, 0, 380], speed: 7, every: [300, 900] });
    F.whale('humpback', { area: [[-900, 900], [1000, 2200]], every: [600, 1500] });
  },
};
