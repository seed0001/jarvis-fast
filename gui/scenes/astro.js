// Where everything in the sky really is: the sun, the moon (and its phase), the planets and the stars' frame, for a
// place on Earth at a moment. World frame of the scenes: +y up, the view looks along +z; a scene's `heading` is the
// compass direction the view faces (degrees from north, clockwise), so the sky turns with it.
//
// Accuracy: the sun to about 0.01°, the moon to about 0.3° (Meeus' short series), the planets to well under a degree
// (JPL's "approximate positions of the planets", 1800-2050). Plenty for the eye.
const D2R = Math.PI / 180;
const norm360 = (a) => ((a % 360) + 360) % 360;

/** Julian day of a Date. */
export const jd = (date) => date.getTime() / 86400000 + 2440587.5;

/** Greenwich mean sidereal time, degrees. */
export function gmst(J) {
  const T = (J - 2451545.0) / 36525;
  return norm360(280.46061837 + 360.98564736629 * (J - 2451545.0) + 0.000387933 * T * T - T * T * T / 38710000);
}

const OBLIQ = 23.4393 * D2R;
/** Ecliptic (longitude, latitude, radians) to equatorial (ra, dec, radians). */
function eclToEq(lon, lat) {
  const s = Math.sin, c = Math.cos;
  const ra = Math.atan2(s(lon) * c(OBLIQ) - Math.tan(lat) * s(OBLIQ), c(lon));
  const dec = Math.asin(s(lat) * c(OBLIQ) + c(lat) * s(OBLIQ) * s(lon));
  return [ra, dec];
}

/** The sun: ecliptic longitude and equatorial place. */
export function sun(J) {
  const n = J - 2451545.0;
  const L = norm360(280.460 + 0.9856474 * n);
  const g = norm360(357.528 + 0.9856003 * n) * D2R;
  const lon = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R;
  const [ra, dec] = eclToEq(lon, 0);
  return { lon, ra, dec, dist: 1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g) };
}

/** The moon (Meeus ch. 47, the larger terms). */
export function moon(J) {
  const T = (J - 2451545.0) / 36525;
  const Lp = norm360(218.3164477 + 481267.88123421 * T);
  const D = norm360(297.8501921 + 445267.1114034 * T) * D2R;
  const M = norm360(357.5291092 + 35999.0502909 * T) * D2R;
  const Mp = norm360(134.9633964 + 477198.8675055 * T) * D2R;
  const F = norm360(93.2720950 + 483202.0175233 * T) * D2R;
  const s = Math.sin;
  const lon = Lp + 6.288774 * s(Mp) + 1.274027 * s(2 * D - Mp) + 0.658314 * s(2 * D) + 0.213618 * s(2 * Mp)
    - 0.185116 * s(M) - 0.114332 * s(2 * F) + 0.058793 * s(2 * D - 2 * Mp) + 0.057066 * s(2 * D - M - Mp)
    + 0.053322 * s(2 * D + Mp) + 0.045758 * s(2 * D - M) - 0.040923 * s(M - Mp) - 0.034720 * s(D) - 0.030383 * s(M + Mp);
  const lat = 5.128122 * s(F) + 0.280602 * s(Mp + F) + 0.277693 * s(Mp - F) + 0.173237 * s(2 * D - F)
    + 0.055413 * s(2 * D - Mp + F) + 0.046271 * s(2 * D - Mp - F);
  const [ra, dec] = eclToEq(lon * D2R, lat * D2R);
  return { ra, dec, lon: lon * D2R, lat: lat * D2R };
}

// JPL approximate Keplerian elements (J2000, valid 1800-2050): a, e, I, L, long.peri, long.node and their rates/century.
const ELEMENTS = {
  mercury: [0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593, 0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
  venus: [0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255, 0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418],
  earth: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0, 0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0],
  mars: [1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
  jupiter: [5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
  saturn: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
};
function helio(name, T) {
  const k = ELEMENTS[name];
  const a = k[0] + k[6] * T, e = k[1] + k[7] * T, I = (k[2] + k[8] * T) * D2R, L = k[3] + k[9] * T;
  const wbar = k[4] + k[10] * T, node = k[5] + k[11] * T;
  const w = (wbar - node) * D2R, M = norm360(L - wbar) * D2R, O = node * D2R;
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 6; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), cI = Math.cos(I), sI = Math.sin(I);
  return [
    (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
    (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
    (sw * sI) * xp + (cw * sI) * yp,
  ];
}
// Visual magnitude (Mallama & Hilton's simpler forms, rings left out for Saturn's tilt): from distances and phase angle.
function planetMag(name, r, d, phase) {
  const i = phase / D2R, l = 5 * Math.log10(r * d);
  switch (name) {
    case 'mercury': return -0.613 + l + 0.06328 * i - 0.0016336 * i * i + 0.000033644 * i ** 3;
    case 'venus': return -4.384 + l - 0.01044 * i + 0.0003687 * i * i;
    case 'mars': return -1.601 + l + 0.02267 * i - 0.0001302 * i * i;
    case 'jupiter': return -9.395 + l + 0.000367 * i;
    case 'saturn': return -8.95 + l + 0.026 * i;
    default: return 6;
  }
}
const PLANET_BV = { mercury: 0.93, venus: 0.82, mars: 1.36, jupiter: 0.83, saturn: 1.04 };
export function planets(J) {
  const T = (J - 2451545.0) / 36525;
  const E = helio('earth', T);
  const out = [];
  for (const name of ['mercury', 'venus', 'mars', 'jupiter', 'saturn']) {
    const P = helio(name, T);
    const g = [P[0] - E[0], P[1] - E[1], P[2] - E[2]];
    const d = Math.hypot(...g), r = Math.hypot(...P);
    const lon = Math.atan2(g[1], g[0]), lat = Math.asin(g[2] / d);
    const [ra, dec] = eclToEq(lon, lat);
    const phase = Math.acos(Math.max(-1, Math.min(1, (r * r + d * d - Math.hypot(...E) ** 2) / (2 * r * d))));
    out.push({ name, ra, dec, mag: planetMag(name, r, d, phase), bv: PLANET_BV[name] });
  }
  return out;
}

/**
 * The 3x3 matrix (column-major, for GLSL) taking an equatorial unit vector (x to RA 0h, z to the north pole) to the
 * scene's world frame, at a place (lat, lon degrees) and heading, at Julian day J.
 */
export function eqToWorld(J, lat, lon, heading) {
  const lst = norm360(gmst(J) + lon) * D2R;
  const phi = lat * D2R, h = heading * D2R;
  // equatorial -> local (east, north, up): rotate by local sidereal time, then tilt by latitude
  const cL = Math.cos(lst), sL = Math.sin(lst), sp = Math.sin(phi), cp = Math.cos(phi);
  // hour-angle frame: x' to the meridian (H = 0), y' to the west (H = -90°)... written straight as ENU rows:
  // a star at (ra, dec): H = lst - ra; east = -cos(dec) sin(H); north = cos(phi) sin(dec) - sin(phi) cos(dec) cos(H);
  // up = sin(phi) sin(dec) + cos(phi) cos(dec) cos(H). In terms of x = cos dec cos ra, y = cos dec sin ra, z = sin dec,
  // with cos(H) = cos(lst)cos(ra) + sin(lst)sin(ra) and sin(H) = sin(lst)cos(ra) - cos(lst)sin(ra):
  const E = [-sL, cL, 0];
  const N = [-sp * cL, -sp * sL, cp];
  const U = [cp * cL, cp * sL, sp];
  // ENU -> world: world z is the heading direction, world x is screen-left of it (right-handed, y up)
  // heading h (from north, clockwise): forward = (east sin h, north cos h); world x = up x forward = to the left.
  const fwd = (v) => Math.sin(h) * dot3(E, v) + Math.cos(h) * dot3(N, v);
  const left = (v) => -Math.cos(h) * dot3(E, v) + Math.sin(h) * dot3(N, v);
  const rows = [[], [], []];
  for (let k = 0; k < 3; k++) {
    const e = [0, 0, 0]; e[k] = 1;
    rows[0][k] = left(e); rows[1][k] = dot3(U, e); rows[2][k] = fwd(e);
  }
  // column-major: column k is where equatorial axis k goes
  return [rows[0][0], rows[1][0], rows[2][0], rows[0][1], rows[1][1], rows[2][1], rows[0][2], rows[1][2], rows[2][2]];
}
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const raDecToEq = (ra, dec) => [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
export const apply = (m, v) => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];

// Light bends in the air: a body near the horizon looks higher than it is (Saemundsson), so the sun clears the sea a
// little before it really has.
export function refract(v) {
  const el = Math.asin(Math.max(-1, Math.min(1, v[1]))) / D2R;
  if (el < -2) return v;
  const R = 1.02 / Math.tan((el + 10.3 / (el + 5.11)) * D2R) / 60;
  const e2 = (el + R) * D2R, h = Math.hypot(v[0], v[2]) || 1;
  return [v[0] / h * Math.cos(e2), Math.sin(e2), v[2] / h * Math.cos(e2)];
}

// The meteor showers: peak (month, day), radiant (ra, dec degrees), zenithal hourly rate, how many days either side.
export const SHOWERS = [
  { name: 'Quadrantids', m: 1, d: 4, ra: 230, dec: 49, zhr: 110, w: 1 },
  { name: 'Lyrids', m: 4, d: 22, ra: 271, dec: 34, zhr: 18, w: 2 },
  { name: 'Eta Aquariids', m: 5, d: 6, ra: 338, dec: -1, zhr: 50, w: 4 },
  { name: 'Southern Delta Aquariids', m: 7, d: 30, ra: 340, dec: -16, zhr: 25, w: 5 },
  { name: 'Perseids', m: 8, d: 12, ra: 48, dec: 58, zhr: 100, w: 4 },
  { name: 'Draconids', m: 10, d: 8, ra: 262, dec: 54, zhr: 10, w: 1 },
  { name: 'Orionids', m: 10, d: 21, ra: 95, dec: 16, zhr: 20, w: 4 },
  { name: 'Leonids', m: 11, d: 17, ra: 152, dec: 22, zhr: 15, w: 2 },
  { name: 'Geminids', m: 12, d: 14, ra: 112, dec: 33, zhr: 150, w: 3 },
  { name: 'Ursids', m: 12, d: 22, ra: 217, dec: 76, zhr: 10, w: 1 },
];
/** The showers active on a date, with how strong each is now (0 to 1 of its peak rate). */
export function showersOn(date) {
  const out = [];
  for (const s of SHOWERS) {
    for (const y of [date.getFullYear() - 1, date.getFullYear(), date.getFullYear() + 1]) {
      const days = (date - new Date(y, s.m - 1, s.d)) / 86400000;
      if (Math.abs(days) < s.w * 3) out.push({ ...s, k: Math.exp(-((days / s.w) ** 2)) });
    }
  }
  return out;
}

/** Everything for a scene at a moment. The scene's clock follows yours: its local solar time is your local solar time. */
export function skyFor(date, place) {
  const HOME_LON = -86.81; // Gardendale, Alabama
  const J = jd(date) - (place.lon - HOME_LON) / 360;
  const M = eqToWorld(J, place.lat, place.lon, place.heading);
  const s = sun(J), m = moon(J);
  const sunV = refract(apply(M, raDecToEq(s.ra, s.dec)));
  const moonV = refract(apply(M, raDecToEq(m.ra, m.dec)));
  // phase: elongation from the sun along the sky; illuminated fraction
  const sEq = raDecToEq(s.ra, s.dec), mEq = raDecToEq(m.ra, m.dec);
  const elong = Math.acos(Math.max(-1, Math.min(1, dot3(sEq, mEq))));
  const illum = (1 - Math.cos(elong)) / 2;
  const waxing = Math.sin(m.lon - s.lon) > 0;
  const pl = planets(J).map((p) => ({ ...p, v: refract(apply(M, raDecToEq(p.ra, p.dec))) }));
  // the ecliptic's pole in the world, for the zodiacal light
  const eclPole = apply(M, [0, -Math.sin(OBLIQ), Math.cos(OBLIQ)]);
  const celPole = apply(M, [0, 0, 1]);
  return { J, M, sun: sunV, moon: moonV, illum, waxing, elong, planets: pl, eclPole, celPole, sunEq: sEq };
}
