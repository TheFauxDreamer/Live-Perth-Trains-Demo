// Static demo: the server's API, worked out in the browser from the baked timetable.
// Answers the page's requests for api/trips, api/live and api/station/<name> (same JSON as server.mjs),
// so the app itself runs unchanged. Delays are simulated (no live data in the demo).
import { clock } from '../js/clock.js';

const PERTH_OFFSET = 8 * 3600;
const DAY = 86400000;
let network = null, timetable = null, calMin = '', calMax = '';
let cache = { key: '', list: [], byId: new Map(), next: new Map(), prev: new Map(), body: null };
export const settings = { delays: true };

const perthNow = () => new Date(clock.now() + PERTH_OFFSET * 1000);               // read with getUTC*()
const perthSecs = () => Math.floor((clock.now() / 1000 + PERTH_OFFSET) % 86400);
const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, '');

// ---------------- timetable for a day ----------------
// The baked timetable covers a limited range of dates. Outside it, use the same weekday in the nearest week
// inside it, so the demo keeps running after the timetable it was built with expires.
function serviceDate(date) {
  let t = date.getTime();
  const lo = Date.UTC(+calMin.slice(0, 4), +calMin.slice(4, 6) - 1, +calMin.slice(6, 8));
  const hi = Date.UTC(+calMax.slice(0, 4), +calMax.slice(4, 6) - 1, +calMax.slice(6, 8));
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (day > hi) t -= Math.ceil((day - hi) / (7 * DAY)) * 7 * DAY;
  else if (day < lo) t += Math.ceil((lo - day) / (7 * DAY)) * 7 * DAY;
  return new Date(t);
}
function activeServices(date) {
  const d = ymd(date), dow = (date.getUTCDay() + 6) % 7;   // Monday = 0
  const set = new Set();
  for (const [id, c] of Object.entries(timetable.calendar)) if (c.days[dow] && d >= c.start && d <= c.end) set.add(id);
  const ex = timetable.exceptions[d];
  if (ex) { ex.add.forEach(s => set.add(s)); ex.remove.forEach(s => set.delete(s)); }
  return set;
}

function todaysTrips() {
  const now = perthNow(), today = ymd(now);
  if (cache.key === today) return cache;
  const svc = serviceDate(now), yest = serviceDate(new Date(now.getTime() - DAY));
  const sToday = activeServices(svc), sYest = activeServices(yest);
  const trips = [];
  for (const t of timetable.trips) {
    if (sToday.has(t.s)) trips.push(t);
    const last = t.st[t.st.length - 1];
    if (sYest.has(t.s) && (last[2] ?? last[1]) > 86400) {
      trips.push({ ...t, st: t.st.map(([i, a, d]) => d === undefined ? [i, a - 86400] : [i, a - 86400, d - 86400]), pl: t.pl });
    }
  }
  const seen = new Set(), uniq = [];
  for (const t of trips) {
    const k = t.r + '|' + t.st.map(x => x[0] + ':' + (x[2] ?? x[1])).join(',');
    if (!seen.has(k)) { seen.add(k); uniq.push(t); }
  }
  const { next, prev } = linkThroughRuns(uniq);
  cache = { key: today, list: uniq, byId: new Map(uniq.map(t => [t.id, t])), next, prev, corridor: null, dirLabel: null,
    body: JSON.stringify({ date: today, trips: uniq.map(({ s, pl, ...t }) => ({ ...t,
      ...(next.has(t.id) && { nx: next.get(t.id) }), ...(prev.has(t.id) && { pv: prev.get(t.id).id, pa: prev.get(t.id).at }) })) }) };
  return cache;
}

// Through-running (Yanchep <-> Mandurah): trip B starts with the two stops trip A ends with, 0-6 min later.
function linkThroughRuns(trips) {
  const next = new Map(), prev = new Map(), byStart = new Map();
  for (const t of trips) {
    if (t.st.length < 3) continue;
    const k = t.st[0][0] + '>' + t.st[1][0];
    if (!byStart.has(k)) byStart.set(k, []);
    byStart.get(k).push(t);
  }
  for (const a of trips) {
    const n = a.st.length;
    if (n < 3) continue;
    const cands = byStart.get(a.st[n - 2][0] + '>' + a.st[n - 1][0]);
    if (!cands) continue;
    const arr = a.st[n - 1][1];
    let best = null, bestGap = Infinity;
    for (const b of cands) {
      if (b.r === a.r || prev.has(b.id)) continue;
      const gap = (b.st[1][2] ?? b.st[1][1]) - arr;
      if (gap >= 0 && gap <= 360 && gap < bestGap) { best = b; bestGap = gap; }
    }
    if (best) { next.set(a.id, best.id); prev.set(best.id, { id: a.id, at: 1 }); }
  }
  return { next, prev };
}

// ---------------- simulated delays ----------------
// Fixed per physical train (both halves of a through train agree): about 1 in 4 runs 2-8 min late, a few 1 min.
function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rootOf(id) { let r = id; while (cache.prev.has(r)) r = cache.prev.get(r).id; return r; }
function simulatedLive() {
  const c = todaysTrips(), out = {};
  if (!settings.delays) return out;
  const now = perthSecs(), at = clock.now();
  for (const t of c.list) {
    if (t.st[0][1] > now + 3600 || t.st[t.st.length - 1][1] < now - 3600) continue;   // only trains around now
    const h = hash(rootOf(t.id)), r = h % 100;
    const delay = r < 25 ? (120 + (h >>> 8) % 361) : r < 35 ? 60 : 0;
    out[t.id] = { delay, realtime: true, cancelled: false, ncar: (h >>> 4) % 2 ? 6 : 3, series: (h >>> 5) % 2 ? 'C' : 'B',
      status: delay >= 120 ? 2 : 1, detail: delay >= 60 ? `${Math.round(delay / 60)} min delay` : 'On Time',
      platform: null, station: network.stations[t.st[0][0]]?.name || '', at };
  }
  return out;
}

// ---------------- boards (port of server.mjs buildBoard) ----------------
const hhmm = sec => { sec = ((Math.round(sec / 60) * 60) % 86400 + 86400) % 86400; return `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}`; };
function perthStamp(sec) {
  const now = perthNow();
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const d = new Date(midnight + Math.round(sec) * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

function buildBoard(name, max = 8) {
  const c = todaysTrips(), live = simulatedLive();
  const idx = network.stations.findIndex(s => s.name === name);
  const now = perthSecs();
  const lineName = new Map(network.lines.map(l => [l.id, l.name]));
  const rows = [], nextBy = new Map(), corridor = corridorsOf();
  const finalOf = t => { let f = t; while (c.next.has(f.id) && c.byId.has(c.next.get(f.id))) f = c.byId.get(c.next.get(f.id)); return f; };
  const keep = row => {
    const { t, arrival } = row;
    row.fin = arrival ? t : finalOf(t);
    row.dir = dirLabel(t);
    const k = (corridor.get(t.r) || t.r) + '|' + row.dir;
    const o = nextBy.get(k); if (!o || row.dep < o.dep) nextBy.set(k, row);
  };
  for (const t of c.list) {
    const i = t.st.findIndex(x => x[0] === idx);
    if (i < 0) continue;
    const pv = c.prev.get(t.id);
    if (pv && i < pv.at) continue;
    const L = live[t.id] || (pv && live[pv.id]), delay = L ? L.delay : 0;
    if (i === t.st.length - 1) {
      if (c.next.has(t.id) || L?.cancelled) continue;
      const sched = t.st[i][1], dep = sched + delay;
      if (dep < now - 60 || dep > now + 4 * 3600) continue;
      keep({ t, i, sched, dep, L, delay, arrival: true });
      continue;
    }
    const sched = t.st[i][2] ?? t.st[i][1], dep = sched + delay;
    if (dep < now - 60 || dep > now + 4 * 3600) continue;
    const row = { t, i, sched, dep, L, delay };
    rows.push(row);
    if (!L?.cancelled) keep({ ...row });
  }
  rows.sort((a, b) => a.dep - b.dep);
  const common = ({ t, i, sched, L, delay }) => {
    const nx = c.byId.get(c.next.get(t.id));
    return {
      IsRealTime: !!L, TripId: t.id, Destination: t.h, Pattern: '',
      Platform: t.pl?.[i] || '', LineName: lineName.get(t.r) || '', Ncar: L?.ncar ? String(L.ncar) : '',
      Series: L?.series || '', Status: !L ? 0 : delay >= 120 ? 2 : 1,
      StatusDetail: !L ? 'Scheduled' : delay >= 60 ? `${Math.round(delay / 60)} min delay` : 'On Time',
      TripStopSchedule: perthStamp(sched), Source: L ? 'live' : 'timetable', LiveAt: L ? new Date(L.at).toISOString() : null,
      ...(nx && { ContinuesTo: nx.h, ContinuesAs: lineName.get(nx.r) || '' }),
    };
  };
  const list = rows.slice(0, max).map(row => {
    const { IsRealTime, TripId, ...rest } = common(row);
    return { IsRealTime, TripId, Departure: hhmm(row.dep), ...rest };
  });
  const nameOf = si => network.stations[si]?.name || '';
  const next = [...nextBy.values()].map(row => {
    const { t, dep, arrival, fin, dir } = row;
    let first = t;
    for (let p = c.prev.get(first.id); p && c.byId.has(p.id); p = c.prev.get(first.id)) first = c.byId.get(p.id);
    return {
      Kind: arrival ? 'arrival' : 'departure', Direction: dir, Time: hhmm(dep), ...common(row),
      ...(arrival && { Origin: nameOf(first.st[0][0]), ...(first !== t && { Via: nameOf(t.st[0][0]) }) }),
      ...(!arrival && fin !== t && { FinalDestination: fin.h }),
      _sort: (lineName.get(fin.r) || '') + '|' + (arrival ? 0 : 1) + dir,
    };
  }).sort((a, b) => a._sort.localeCompare(b._sort)).map(({ _sort, ...x }) => x);
  // LastUpdated stays empty: the board header then says "Timetable" rather than claiming live data
  return { result: 'success', data: { Station: name, Source: 'demo', LastUpdated: null, LastUpstreamRequest: null,
    StatusDetailList: list, NextByDirection: next } };
}

function corridorsOf() {
  const c = todaysTrips();
  if (c.corridor) return c.corridor;
  const parent = new Map();
  const find = r => { while (parent.has(r) && parent.get(r) !== r) r = parent.get(r); return r; };
  for (const [a, b] of c.next) {
    const ra = find(c.byId.get(a)?.r), rb = find(c.byId.get(b)?.r);
    if (!ra || !rb || ra === rb) continue;
    const [lo, hi] = [ra, rb].sort();
    parent.set(lo, lo); parent.set(hi, lo);
  }
  const out = new Map();
  for (const l of network.lines) out.set(l.id, find(l.id));
  return (c.corridor = out);
}
function dirLabel(t) {
  const c = todaysTrips();
  if (!c.dirLabel) {
    const longest = new Map();
    for (const x of c.list) { const k = x.r + '|' + x.d, o = longest.get(k); if (!o || x.st.length > o.st.length) longest.set(k, x); }
    c.dirLabel = new Map([...longest].map(([k, x]) => [k, compass(x.st[0][0], x.st.at(-1)[0])]));
  }
  return c.dirLabel.get(t.r + '|' + t.d) || '';
}
function compass(a, b) {
  const A = network.stations[a], B = network.stations[b];
  if (!A || !B || A.lat == null || B.lat == null) return '';
  const dy = B.lat - A.lat, dx = (B.lon - A.lon) * Math.cos(A.lat * Math.PI / 180);
  return Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? 'Northbound' : 'Southbound') : (dx > 0 ? 'Eastbound' : 'Westbound');
}

// ---------------- answer the page's requests ----------------
export function installBackend() {
  const realFetch = window.fetch.bind(window);
  const ready = Promise.all([
    realFetch('data/network.json').then(r => r.json()),
    realFetch('data/timetable.json').then(r => r.json()),
  ]).then(([n, t]) => {
    network = n; timetable = t;
    const cal = Object.values(t.calendar);
    calMin = cal.reduce((m, c) => c.start < m ? c.start : m, '99999999');
    calMax = cal.reduce((m, c) => c.end > m ? c.end : m, '00000000');
  });
  const json = obj => new Response(typeof obj === 'string' ? obj : JSON.stringify(obj),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (input, init) => {
    const path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
    if (path.endsWith('/api/trips')) { await ready; return json(todaysTrips().body); }
    if (path.endsWith('/api/live')) {
      await ready;
      return json({ now: clock.now(), trips: simulatedLive(), aliases: {}, intervalS: 900, lastResult: 'ok' });
    }
    const m = /\/api\/station\/(.+)$/.exec(path);
    if (m) {
      await ready;
      const name = decodeURIComponent(m[1]);
      if (!network.stations.some(s => s.name === name)) return new Response('{"error":"unknown station"}', { status: 404 });
      return json(buildBoard(name));
    }
    return realFetch(input, init);
  };
  return ready;
}
