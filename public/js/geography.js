// Simple geography under the geographic map: flat shapes for ocean, rivers, lakes, parks, hills and places.
// Hand-simplified from real coordinates ([lat, lon]); approximate by design (a few hundred metres here and there).
// Each layer has its own class so the Display menu can hide it (pure CSS, see [data-geo-off] in app.css).
import { project } from './schematic.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};
const d = (pts, close = true) => 'M' + pts.map(([la, lo]) => project(la, lo).map(v => v.toFixed(0)).join(' ')).join('L') + (close ? 'Z' : '');
const blob = (lat, lon, rLat, rLon) => { // small ellipse (lakes)
  const pts = [];
  for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; pts.push([lat + Math.sin(a) * rLat, lon + Math.cos(a) * rLon]); }
  return pts;
};

// Coastline north -> south (mainland side)
const COAST = [
  [-31.25, 115.46], [-31.35, 115.51], [-31.43, 115.555], [-31.49, 115.585], [-31.53, 115.617], [-31.58, 115.645],
  [-31.61, 115.664], [-31.64, 115.679], [-31.685, 115.700], [-31.725, 115.717], [-31.76, 115.732], [-31.78, 115.737],
  [-31.805, 115.737], [-31.815, 115.742], [-31.83, 115.748], [-31.86, 115.752], [-31.895, 115.754], [-31.935, 115.756],
  [-31.965, 115.757], [-31.995, 115.751], [-32.02, 115.748], [-32.035, 115.743], [-32.050, 115.736],
  [-32.057, 115.741], [-32.07, 115.750], [-32.10, 115.758], [-32.125, 115.760], [-32.133, 115.746], [-32.142, 115.757],
  [-32.17, 115.770], [-32.20, 115.772], [-32.24, 115.774], [-32.262, 115.760], [-32.272, 115.735], [-32.268, 115.705],
  [-32.262, 115.688], [-32.275, 115.684], [-32.29, 115.700], [-32.305, 115.716], [-32.325, 115.735], [-32.37, 115.737],
  [-32.40, 115.745], [-32.445, 115.754], [-32.475, 115.750], [-32.50, 115.738], [-32.522, 115.716], [-32.55, 115.703],
  [-32.60, 115.668], [-32.70, 115.635], [-32.80, 115.615], [-32.95, 115.60],
];
const OCEAN = [...COAST, [-32.95, 115.0], [-31.25, 115.0]];
const ISLANDS = {
  rottnest: [[-31.988, 115.452], [-31.986, 115.49], [-31.99, 115.52], [-31.996, 115.545], [-32.0, 115.558], [-32.013, 115.556],
    [-32.022, 115.538], [-32.02, 115.505], [-32.028, 115.475], [-32.02, 115.452]],
  garden: [[-32.155, 115.676], [-32.18, 115.69], [-32.21, 115.695], [-32.245, 115.689], [-32.262, 115.676], [-32.24, 115.662],
    [-32.20, 115.661], [-32.17, 115.664]],
  carnac: blob(-32.121, 115.663, 0.004, 0.005),
};

// Swan River estuary, Fremantle -> the Causeway (north bank upstream, south bank back down)
const SWAN = [
  [-32.047, 115.735], [-32.044, 115.746], [-32.040, 115.752], [-32.033, 115.760], [-32.025, 115.766], [-32.018, 115.771],
  [-32.010, 115.775], [-32.004, 115.783], [-31.996, 115.787], [-31.992, 115.795], [-31.995, 115.805], [-31.988, 115.812],
  [-31.981, 115.818], [-31.974, 115.822], [-31.968, 115.829], [-31.965, 115.837], [-31.960, 115.845], [-31.958, 115.852],
  [-31.9592, 115.857], [-31.958, 115.866], [-31.957, 115.875], [-31.958, 115.882],
  [-31.966, 115.884], [-31.968, 115.875], [-31.967, 115.866], [-31.968, 115.856], [-31.966, 115.849], [-31.975, 115.849],
  [-31.99, 115.851], [-32.0, 115.852], [-32.006, 115.848], [-32.012, 115.840], [-32.02, 115.835], [-32.028, 115.822],
  [-32.03, 115.805], [-32.016, 115.792], [-32.022, 115.784], [-32.03, 115.775], [-32.038, 115.765], [-32.045, 115.757],
  [-32.0495, 115.752], [-32.0505, 115.745], [-32.0525, 115.737],
];
// Upper Swan, from the Causeway past Burswood, Maylands, Bayswater and Guildford into the Swan Valley (a stroke)
const SWAN_UP = [
  [-31.962, 115.884], [-31.957, 115.887], [-31.950, 115.886], [-31.943, 115.889], [-31.938, 115.896], [-31.940, 115.905],
  [-31.948, 115.908], [-31.955, 115.913], [-31.953, 115.922], [-31.945, 115.927], [-31.935, 115.931], [-31.926, 115.934],
  [-31.922, 115.944], [-31.912, 115.957], [-31.903, 115.961], [-31.893, 115.962], [-31.882, 115.967], [-31.865, 115.978],
  [-31.84, 115.985], [-31.81, 115.99], [-31.78, 116.0], [-31.75, 116.015], [-31.70, 116.03],
];
const HELENA = [[-31.900, 115.963], [-31.905, 115.98], [-31.912, 115.995], [-31.92, 116.02], [-31.93, 116.06], [-31.95, 116.10]];
// Canning River from where it meets the Swan (Point Heathcote) upstream; its north shore runs just south of
// Canning Bridge station, which sits on land at the north end of the bridge
const CANNING = [
  [-32.006, 115.848], [-32.0115, 115.853], [-32.0125, 115.862], [-32.015, 115.873], [-32.019, 115.885], [-32.025, 115.898],
  [-32.032, 115.893], [-32.03, 115.878], [-32.025, 115.865], [-32.021, 115.855], [-32.018, 115.846],
];
// upper Canning: between Beckenham and Thornlie, then past Maddington and Gosnells (clear of the stations)
const CANNING_UP = [
  [-32.028, 115.897], [-32.035, 115.913], [-32.032, 115.928], [-32.036, 115.945], [-32.036, 115.957], [-32.043, 115.963],
  [-32.052, 115.972], [-32.062, 115.985], [-32.075, 115.995], [-32.09, 116.0], [-32.11, 116.025], [-32.13, 116.06], [-32.16, 116.10],
];
const PEEL = [
  [-32.528, 115.722], [-32.535, 115.735], [-32.545, 115.762], [-32.55, 115.80], [-32.572, 115.83], [-32.61, 115.825],
  [-32.635, 115.785], [-32.66, 115.745], [-32.72, 115.735], [-32.78, 115.725], [-32.80, 115.705], [-32.76, 115.690],
  [-32.70, 115.690], [-32.645, 115.700], [-32.60, 115.715], [-32.565, 115.718], [-32.545, 115.715],
];
const LAKES = {
  joondalup: [[-31.70, 115.772], [-31.72, 115.782], [-31.745, 115.787], [-31.77, 115.793], [-31.795, 115.802], [-31.80, 115.796],
    [-31.775, 115.786], [-31.75, 115.780], [-31.725, 115.774], [-31.705, 115.767]],
  herdsman: blob(-31.922, 115.806, 0.008, 0.007),
  monger: blob(-31.927, 115.829, 0.003, 0.003),
  thomsons: blob(-32.150, 115.825, 0.008, 0.006),
};

const PARKS = [
  { name: 'Kings Park', at: [-31.957, 115.833], pts: [[-31.950, 115.838], [-31.953, 115.846], [-31.9585, 115.8455], [-31.963, 115.837], [-31.966, 115.829], [-31.963, 115.822], [-31.955, 115.825]] },
  { name: 'Bold Park', at: [-31.945, 115.775], pts: [[-31.932, 115.768], [-31.935, 115.788], [-31.952, 115.790], [-31.958, 115.778], [-31.950, 115.768]] },
  { name: 'Whiteman Park', at: [-31.83, 115.945], pts: [[-31.80, 115.925], [-31.80, 115.962], [-31.832, 115.968], [-31.86, 115.958], [-31.862, 115.928], [-31.835, 115.920]] },
  { name: 'Yanchep National Park', at: [-31.545, 115.69], pts: [[-31.50, 115.665], [-31.50, 115.715], [-31.58, 115.72], [-31.59, 115.69], [-31.545, 115.665]] },
  { name: 'Neerabup', at: [-31.68, 115.755], pts: [[-31.64, 115.735], [-31.64, 115.755], [-31.70, 115.770], [-31.715, 115.762], [-31.66, 115.738]] },
  { name: 'Jandakot', at: [-32.13, 115.885], pts: [[-32.10, 115.87], [-32.10, 115.90], [-32.16, 115.90], [-32.17, 115.875], [-32.13, 115.865]] },
];
// Foot of the Darling Scarp, north -> south; everything east of it is "the hills"
const SCARP = [
  [-31.55, 116.08], [-31.70, 116.06], [-31.78, 116.04], [-31.85, 116.03], [-31.89, 116.025], [-31.95, 116.025], [-32.00, 116.015],
  [-32.05, 116.022], [-32.10, 116.03], [-32.15, 116.032], [-32.22, 116.04], [-32.30, 116.05], [-32.50, 116.05], [-32.95, 116.06],
];
const HILLS = [...SCARP, [-32.95, 116.8], [-31.55, 116.8]];

const CBD = [[-31.946, 115.848], [-31.944, 115.862], [-31.948, 115.872], [-31.956, 115.871], [-31.958, 115.858], [-31.955, 115.848]];
const AIRPORT = [[-31.926, 115.958], [-31.919, 115.975], [-31.926, 115.990], [-31.945, 116.0], [-31.966, 115.990], [-31.969, 115.965], [-31.945, 115.955]];

// Area names (not station names) and water names. 'minor' ones only show once zoomed in a little.
const PLACES = [
  ['Two Rocks', -31.495, 115.61], ['Wanneroo', -31.75, 115.815], ['Swan Valley', -31.82, 116.015], ['Kalamunda', -31.975, 116.06],
  ['Baldivis', -32.33, 115.83], ['Rottnest Island', -32.006, 115.505], ['Garden Island', -32.205, 115.678],
  ['Hillarys', -31.81, 115.765, 'minor'], ['Scarborough', -31.895, 115.775, 'minor'], ['City Beach', -31.932, 115.792, 'minor'],
  ['Belmont', -31.958, 115.935, 'minor'], ['South Perth', -31.978, 115.862, 'minor'], ['Melville', -32.04, 115.80, 'minor'],
  ['Canning Vale', -32.075, 115.915, 'minor'], ['Perth Airport', -31.925, 115.972, 'minor'],
];
const WATER_NAMES = [
  ['Indian Ocean', -31.80, 115.58, 'ocean'], ['Cockburn Sound', -32.19, 115.735, 'ocean'], ['Warnbro Sound', -32.335, 115.705, 'ocean'],
  ['Swan River', -32.012, 115.818, 'water minor'], ['Canning River', -32.04, 115.905, 'water minor'], ['Peel Inlet', -32.59, 115.775, 'water'],
  ['Harvey Estuary', -32.72, 115.712, 'water'],
];

export function drawGeography(g) {
  g.replaceChildren();
  const hills = el('g', { class: 'geo-hills' }, g);
  el('path', { d: d(HILLS), class: 'geo-hill' }, hills);
  el('path', { d: d(SCARP, false), class: 'geo-scarp' }, hills);
  const hl = el('text', { class: 'geo-name place', 'text-anchor': 'middle' }, hills);
  const [hx, hy] = project(-32.06, 116.10); hl.setAttribute('x', hx); hl.setAttribute('y', hy); hl.textContent = 'Perth Hills';


  const parks = el('g', { class: 'geo-parks' }, g);       // under the water: the river always wins at a shoreline
  for (const p of PARKS) el('path', { d: d(p.pts), class: 'geo-park' }, parks);

  const places = el('g', { class: 'geo-places' }, g);     // also under the water
  el('path', { d: d(AIRPORT), class: 'geo-airport' }, places);
  el('path', { d: d(CBD), class: 'geo-cbd' }, places);

  const ocean = el('g', { class: 'geo-ocean' }, g);
  el('path', { d: d(OCEAN), class: 'geo-sea' }, ocean);
  for (const pts of Object.values(ISLANDS)) el('path', { d: d(pts), class: 'geo-island' }, ocean);

  const water = el('g', { class: 'geo-water' }, g);
  el('path', { d: d(SWAN_UP, false), class: 'geo-river' }, water);
  el('path', { d: d(HELENA, false), class: 'geo-river minor' }, water);
  el('path', { d: d(CANNING_UP, false), class: 'geo-river minor' }, water);
  for (const pts of [SWAN, CANNING, PEEL, ...Object.values(LAKES)]) el('path', { d: d(pts), class: 'geo-lake' }, water);


  // names last, so no shape covers them
  const name = (text, lat, lon, cls, parent) => {
    const [x, y] = project(lat, lon);
    const t = el('text', { x: x.toFixed(0), y: y.toFixed(0), class: 'geo-name ' + cls, 'text-anchor': 'middle' }, parent);
    t.textContent = text;
  };
  for (const p of PARKS) name(p.name, ...p.at, 'park', el('g', { class: 'geo-parks' }, g));
  const names = el('g', { class: 'geo-places' }, g);
  for (const [n, la, lo, tier] of PLACES) name(n, la, lo, 'place' + (tier ? ' ' + tier : ''), names);
  name('Perth CBD', -31.9505, 115.852, 'place cbd', names);
  for (const [n, la, lo, layer] of WATER_NAMES) {
    const [lay, tier] = layer.split(' ');
    name(n, la, lo, 'water' + (tier ? ' ' + tier : ''), el('g', { class: 'geo-' + lay }, g));
  }
}
