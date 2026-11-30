// Schematic ("classic metro") layout of the Perth rail network.
// Every station has a grid position; every link between neighbouring stations runs at 0/45/90 degrees.
// Lines that share track are drawn as parallel bands. Positions are in grid units (U px each).

export const U = 60;          // px per grid unit
export const GAP = 7;         // px between parallel line centres
export const LINE_W = 6;      // px line stroke

// Order used to stack lines on shared track (first = north/west side).
const LINE_ORDER = ['Yanchep', 'Ellenbrook', 'Midland', 'Airport', 'Fremantle', 'Armadale', 'Thornlie-Cockburn', 'Mandurah'];

// name (without " Stn") -> [x, y, label]
// label: r l t b (horizontal right/left/above/below), ur dl (diagonal, perpendicular to SE lines), ul dr
const L = {
  // Perth hub
  'Perth': [0, 0, 'tr'], 'Perth Underground': [-0.5, 1, 'r'], 'Elizabeth Quay': [-0.5, 2, 'r'],
  // West trunk (Fremantle + Airport)
  'City West': [-1, 0, 'ur'], 'West Leederville': [-2, 0, 'dl'], 'Subiaco': [-3, 0, 'dl'], 'Daglish': [-4, 0, 'dl'],
  'Shenton Park': [-5, 0, 'dl'], 'Karrakatta': [-6, 0, 'dl'], 'Loch Street': [-7, 0, 'dl'], 'Claremont': [-8, 0, 'ur'],
  // Fremantle
  'Swanbourne': [-9, 1, 'l'], 'Grant Street': [-10, 2, 'l'], 'Cottesloe': [-11, 3, 'l'], 'Mosman Park': [-11, 4, 'l'],
  'Victoria Street': [-11, 5, 'l'], 'North Fremantle': [-11, 6, 'l'], 'Fremantle': [-11, 7, 'l'],
  // Yanchep
  'Yanchep': [-3.5, -14, 'r'], 'Eglinton': [-3.5, -13, 'r'], 'Alkimos': [-3.5, -12, 'r'], 'Butler': [-3.5, -11, 'r'],
  'Clarkson': [-3.5, -10, 'r'], 'Currambine': [-3.5, -9, 'r'], 'Joondalup': [-3.5, -8, 'r'], 'Edgewater': [-3.5, -7, 'r'],
  'Whitfords': [-3.5, -6, 'r'], 'Greenwood': [-3.5, -5, 'r'], 'Warwick': [-3.5, -4, 'r'], 'Stirling': [-3.5, -3, 'r'],
  'Glendalough': [-3.5, -2, 'r'], 'Leederville': [-2.5, -1, 'r'],
  // Mandurah
  'Canning Bridge': [-0.5, 4, 'l'], 'Bull Creek': [-0.5, 6, 'l'], 'Murdoch': [-0.5, 8, 'l'], 'Cockburn Central': [-0.5, 10, 'l'],
  'Aubin Grove': [-0.5, 11, 'l'], 'Kwinana': [-0.5, 12, 'l'], 'Wellard': [-0.5, 13, 'l'], 'Rockingham': [-0.5, 14, 'l'],
  'Warnbro': [-0.5, 15, 'l'], 'Lakelands': [-0.5, 16, 'l'], 'Mandurah': [-0.5, 17, 'l'],
  // East trunk
  'Mciver': [1, 0, 'dl'], 'Claisebrook': [2, 0, 'ul'],
  'East Perth': [3, -1, 'l'], 'Mt Lawley': [4, -2, 'l'], 'Maylands': [5, -3, 'l'], 'Meltham': [6, -4, 'l'], 'Bayswater': [7, -5, 'l'],
  // Midland
  'Ashfield': [8, -5, 'ur'], 'Bassendean': [9, -5, 'ur'], 'Success Hill': [10, -5, 'ur'], 'Guildford': [11, -5, 'ur'],
  'East Guildford': [12, -5, 'ur'], 'Woodbridge': [13, -5, 'ur'], 'Midland': [14, -5, 'ur'],
  // Airport
  'Redcliffe': [8, -4, 'dl'], 'Airport Central': [9, -3, 'dl'], 'High Wycombe': [10, -2, 'dl'],
  // Ellenbrook
  'Morley': [7, -6, 'l'], 'Noranda': [7, -7, 'l'], 'Ballajura': [7, -8, 'l'], 'Whiteman Park': [7, -9, 'l'], 'Ellenbrook': [7, -10, 'l'],
  // Armadale / Thornlie trunk
  'Perth Stadium': [3, 1, 'ur'], 'Burswood': [4, 2, 'ur'], 'Victoria Park': [5, 3, 'ur'], 'Carlisle': [6, 4, 'ur'],
  'Oats Street': [7, 5, 'ur'], 'Queens Park': [8, 6, 'ur'], 'Cannington': [9, 7, 'ur'], 'Beckenham': [10, 8, 'r'],
  // Armadale
  'Kenwick': [11, 9, 'ur'], 'Maddington': [12, 10, 'ur'], 'Gosnells': [13, 11, 'r'], 'Seaforth': [13, 12, 'r'],
  'Kelmscott': [13, 13, 'r'], 'Challis': [13, 14, 'r'], 'Sherwood': [13, 15, 'r'], 'Armadale': [13, 16, 'r'], 'Byford': [13, 17, 'r'],
  // Thornlie-Cockburn
  'Thornlie': [9, 9, 'l'], 'Nicholson Rd': [8, 10, 'b'], 'Ranford Rd': [4, 10, 'b'],
};

// Small notes printed on the map under a station's label
export const NOTES = [{ station: 'Elizabeth Quay', text: 'Yanchep ⇄ Mandurah trains run through' }];

// Stations drawn as one interchange complex (joined by a connector)
export const COMPLEXES = [['Perth', 'Perth Underground']];

// ---- Geographic layout: true positions, projected to map units ----
// Equirectangular around Perth, GEO_KM map units per km. Good to well under 1 % over the network's 110 km.
export const GEO_KM = 40;
const LAT0 = -31.95, LON0 = 115.86, KM_LAT = 111.32, KM_LON = 111.32 * Math.cos(LAT0 * Math.PI / 180);
export const project = (lat, lon) => [(lon - LON0) * KM_LON * GEO_KM, -(lat - LAT0) * KM_LAT * GEO_KM];

// Label side for crowded stations in the geographic layout (elsewhere it is worked out from the line direction)
const GEO_LABEL = {
  'Perth': 'tr', 'Perth Underground': 'l', 'Elizabeth Quay': 'b', 'City West': 'b', 'Mciver': 'b', 'Claisebrook': 'r',
  'East Perth': 'r', 'Perth Stadium': 'r', 'Leederville': 't', 'West Leederville': 'b', 'Subiaco': 'b', 'Daglish': 't',
  'Shenton Park': 'b', 'Bayswater': 'b', 'Ashfield': 'b', 'Meltham': 'l', 'Maylands': 'l', 'Mt Lawley': 'l', 'Burswood': 'r',
  'Cannington': 'l', 'Beckenham': 'r', 'Queens Park': 'l', 'Thornlie': 'r', 'Kenwick': 'r', 'Cockburn Central': 'r',
  'Redcliffe': 'r', 'Bassendean': 'b', 'Success Hill': 't', 'Guildford': 'b', 'East Guildford': 't',
  'Woodbridge': 'b', 'Midland': 'r', 'Morley': 'r', 'Victoria Park': 'l', 'Carlisle': 'l', 'Oats Street': 'r',
};

export const shortName = n => n.replace(/ Stn$/, '');
export const lineKey = n => n.replace(/ Line$/, '');

/** Build the schematic geometry from network.json. */
export function buildSchematic(network, { layout = 'schematic' } = {}) {
  const geo = layout === 'geo';
  const gap = geo ? 4.5 : GAP, lineW = geo ? 4 : LINE_W;
  const st = network.stations;
  const pos = new Map(); // station index -> {x, y, label}
  st.forEach((s, i) => {
    if (geo) {
      if (s.lat == null || s.lon == null) return;
      const [x, y] = project(s.lat, s.lon);
      pos.set(i, { x, y, label: GEO_LABEL[shortName(s.name)] });
      return;
    }
    const p = L[shortName(s.name)];
    if (p) pos.set(i, { x: p[0] * U, y: p[1] * U, label: p[2] });
  });

  // Unknown stations (e.g. a new station added to the timetable): place midway between known neighbours.
  for (const line of network.lines) {
    line.stations.forEach((si, k) => {
      if (pos.has(si)) return;
      let a = k - 1; while (a >= 0 && !pos.has(line.stations[a])) a--;
      let b = k + 1; while (b < line.stations.length && !pos.has(line.stations[b])) b++;
      const pa = pos.get(line.stations[a]), pb = pos.get(line.stations[b]);
      if (pa && pb) pos.set(si, { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2, label: 'r' });
      else if (pa || pb) { const q = pa || pb; pos.set(si, { x: q.x + U, y: q.y, label: 'r' }); }
      console.warn('schematic: no layout for', st[si].name);
    });
  }

  // Which lines use each edge
  const edgeKey = (a, b) => a < b ? a + '-' + b : b + '-' + a;
  const order = n => { const i = LINE_ORDER.indexOf(lineKey(n)); return i < 0 ? 99 : i; };
  const edges = new Map();
  for (const line of network.lines) {
    for (let k = 0; k + 1 < line.stations.length; k++) {
      const key = edgeKey(line.stations[k], line.stations[k + 1]);
      if (!edges.has(key)) edges.set(key, []);
      const arr = edges.get(key);
      if (!arr.includes(line.name)) arr.push(line.name);
    }
  }
  for (const arr of edges.values()) arr.sort((a, b) => order(a) - order(b));

  const lines = network.lines.map(line => {
    const P = line.stations.map(si => pos.get(si));
    const segs = [];
    for (let k = 0; k + 1 < P.length; k++) {
      const a = P[k], b = P[k + 1];
      const users = edges.get(edgeKey(line.stations[k], line.stations[k + 1]));
      const off = (users.indexOf(line.name) - (users.length - 1) / 2) * gap;
      // canonical direction so every line on an edge agrees on which side is "negative"
      let dx = b.x - a.x, dy = b.y - a.y;
      if (dx < 0 || (dx === 0 && dy < 0)) { dx = -dx; dy = -dy; }
      const len = Math.hypot(dx, dy) || 1;
      const ox = (-dy / len) * off, oy = (dx / len) * off;
      segs.push({ A: [a.x + ox, a.y + oy], B: [b.x + ox, b.y + oy], off });
    }
    // The drawn path, with the distance along it of every vertex (pcum) and of every station (cum).
    // Trains are placed by distance along this same path, so they follow the line exactly, jogs included.
    const S = [];       // per-station point on this line's band
    const path = [], pcum = [], cum = [];
    const add = pt => {
      const prev = path[path.length - 1];
      pcum.push(prev ? pcum[pcum.length - 1] + Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) : 0);
      path.push(pt);
      return pcum[pcum.length - 1];
    };
    segs.forEach((s, k) => {
      if (k === 0) { S.push(s.A); cum.push(add(s.A)); return; }
      const p = segs[k - 1];
      let j = intersect(p.A, p.B, s.A, s.B), far = false;
      // true positions: nearly-straight or very sharp bends meet far from the station, so draw a short jog instead
      if (geo && j && Math.hypot(j[0] - p.B[0], j[1] - p.B[1]) > gap * 2 + 1) { j = null; far = true; }
      if (j) { S.push(j); cum.push(add(j)); }
      else if (p.off === s.off && !far) { S.push(p.B); cum.push(add(p.B)); }
      else { // parallel jog where the number of lines sharing the track changes: station sits mid-jog
        const d1 = add(p.B), d2 = add(s.A);
        S.push([(p.B[0] + s.A[0]) / 2, (p.B[1] + s.A[1]) / 2]); cum.push((d1 + d2) / 2);
      }
    });
    const last = segs[segs.length - 1];
    if (last) { S.push(last.B); cum.push(add(last.B)); }
    else if (P[0]) { const q = [P[0].x, P[0].y]; S.push(q); cum.push(add(q)); }

    const index = new Map(line.stations.map((si, k) => [si, k]));
    return { ...line, key: lineKey(line.name), S, cum, index, path, pcum,
      d: 'M' + path.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') };
  });

  // Station symbols: where a station sits on several bands, draw a capsule across them
  const symbols = [];
  for (const [si, p] of pos) {
    const pts = [];
    for (const l of lines) { const k = l.index.get(si); if (k !== undefined) pts.push(l.S[k]); }
    if (!pts.length) continue;
    let a = pts[0], b = pts[0], best = 0;
    for (const p1 of pts) for (const p2 of pts) {
      const d = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]);
      if (d > best) { best = d; a = p1; b = p2; }
    }
    const nb = new Set();
    for (const l of lines) { const k = l.index.get(si); if (k === undefined) continue; if (k > 0) nb.add(l.stations[k - 1]); if (k + 1 < l.stations.length) nb.add(l.stations[k + 1]); }
    symbols.push({ si, name: st[si].name, x: p.x, y: p.y, label: p.label, a, b, lines: pts.length, junction: nb.size > 2,
      terminus: lines.some(l => l.stations[0] === si || l.stations[l.stations.length - 1] === si) });
  }

  // Geographic layout: put a label without an override on the side away from the line and the neighbours
  if (geo) {
    // horizontal labels only: they read best over real geography (a label reaches ~3 times further sideways than up)
    const DIR8 = [['r', 1, 0], ['l', -1, 0], ['t', 0, -1], ['b', 0, 1]];
    for (const s of symbols) {
      if (s.label) continue;
      const near = [];
      for (const l of lines) {
        const k = l.index.get(s.si); if (k === undefined) continue;
        for (const kk of [k - 1, k + 1]) { const q = pos.get(l.stations[kk]); if (q) near.push([q.x - s.x, q.y - s.y]); }
      }
      for (const o of symbols) { const dx = o.x - s.x, dy = o.y - s.y; if (o !== s && Math.hypot(dx, dy) < 160) near.push([dx, dy]); }
      let best = 'r', bestScore = Infinity;
      for (const [k, ux, uy] of DIR8) {
        let sc = k === 'r' ? 0 : k === 'l' ? 0.05 : 0.15;    // prefer a label to the right
        for (const [dx, dy] of near) { const d = Math.hypot(dx, dy) || 1; sc += Math.max(0, (dx * ux + dy * uy) / d) / Math.sqrt(d); }
        if (sc < bestScore) { bestScore = sc; best = k; }
      }
      s.label = best;
    }
  }

  const complexes = COMPLEXES.map(names => names.map(n => symbols.find(s => shortName(s.name) === n)).filter(Boolean))
    .filter(c => c.length > 1);

  // bounds
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of symbols) { minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x); minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y); }
  const pad = geo ? GEO_KM * 4 : U * 2.2;
  // geographic: a little more room south of Mandurah for the Peel Inlet
  const bounds = geo ? { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2.5 }
    : { x: minX - pad, y: minY - pad * 0.7, w: maxX - minX + pad * 2, h: maxY - minY + pad * 1.4 };
  return { layout, gap, lineW, lines, symbols, complexes, pos, bounds };
}

function intersect(a1, a2, b1, b2) {
  const d1x = a2[0] - a1[0], d1y = a2[1] - a1[1], d2x = b2[0] - b1[0], d2y = b2[1] - b1[1];
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((b1[0] - a1[0]) * d2y - (b1[1] - a1[1]) * d2x) / den;
  return [a1[0] + t * d1x, a1[1] + t * d1y];
}

/** Point on a line's drawn path at a distance along it, plus the path's direction there (degrees). */
export function pointAt(line, dist) {
  const { path, pcum } = line;
  const n = pcum.length - 1;
  if (n < 1) return { x: path[0][0], y: path[0][1], angle: 0 };
  const d = Math.min(Math.max(dist, 0), pcum[n]);
  let lo = 0, hi = n;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pcum[m] <= d) lo = m; else hi = m; }
  const a = path[lo], b = path[hi];
  const f = (d - pcum[lo]) / ((pcum[hi] - pcum[lo]) || 1);
  return { x: a[0] + f * (b[0] - a[0]), y: a[1] + f * (b[1] - a[1]), angle: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI };
}

/** The part of a line's drawn path between two distances along it (for highlighting a train's route). */
export function subPath(line, d0, d1) {
  if (d1 < d0) [d0, d1] = [d1, d0];
  const pts = [pointAt(line, d0)];
  line.pcum.forEach((c, i) => { if (c > d0 && c < d1) pts.push({ x: line.path[i][0], y: line.path[i][1] }); });
  pts.push(pointAt(line, d1));
  return pts;
}
