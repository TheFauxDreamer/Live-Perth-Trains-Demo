#!/usr/bin/env node
// Perth Trains Live - zero-dependency server.
//
//  GET /                       static front end (public/)
//  GET /data/network.json      lines and stations (from GTFS)
//  GET /api/trips              today's rail trips (scheduled)
//  GET /api/live               last known delay/cancellation per trip
//  GET /api/station/:name      departures for one station, built locally (same JSON shape as the upstream),
//                              plus data.NextByDirection: the next train per line + direction (an arrival where the
//                              direction ends here, e.g. at a line's terminus, else a departure)
//  GET /healthz                health check
//
// The live data comes from the endpoint behind the operator's public "Live Train Times" page.
// It is undocumented and rate-limited per IP. It's OFF by default (UPSTREAM_MIN_INTERVAL_S=0); when switched on, the
// server calls it at most once per interval, for everyone (see below).

import { createServer } from 'node:http';
import { readFile, writeFile, rename, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, extname, dirname, resolve, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(ROOT, 'public');
const DATA = process.env.DATA_DIR || join(ROOT, 'data');
const PORT = +process.env.PORT || 8080;
// At most one upstream request per this many seconds. Default 0 = never call the unofficial live endpoint (timetable
// only). Opt in with e.g. UPSTREAM_MIN_INTERVAL_S=900 (see README: unofficial, rate-limited, use at your own risk).
const INTERVAL_S = process.env.UPSTREAM_MIN_INTERVAL_S === undefined ? 0 : Math.max(0, +process.env.UPSTREAM_MIN_INTERVAL_S);
// Stations the budget is spent on first (comma-separated GTFS names).
const PRIORITY = (process.env.PRIORITY_STATIONS ?? 'Perth Stn').split(',').map(x => x.trim()).filter(Boolean);
const UPSTREAM = 'https://www.transperth.wa.gov.au/API/TrainLiveTimes/LiveStatus/GetStationLiveStatusAsync';
const UPSTREAM_HEADERS = {
  ModuleId: '5111', TabId: '248',
  Accept: 'application/json, text/javascript, */*; q=0.01',
  'X-Requested-With': 'XMLHttpRequest',
  'User-Agent': 'perth-trains-live/1.0 (open-source, personal use)',
};
const PERTH_OFFSET = 8 * 3600; // Perth is UTC+8 all year (no daylight saving)
// Bump on every code change, so /healthz shows which version is running after an update.
const VERSION = '2026-11-30.2';

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------------- time helpers ----------------
const perthNow = () => new Date(Date.now() + PERTH_OFFSET * 1000);          // read with getUTC*()
const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, '');
const perthSecs = () => Math.floor((Date.now() / 1000 + PERTH_OFFSET) % 86400);

// ---------------- GTFS data ----------------
let network = null, timetable = null, stationNames = new Set(), tripsCache = { date: '', body: null, ids: new Set(), byPattern: new Map(), list: [] };
let allTrips = new Map(); // every rail trip in the feed, any service day
const aliases = new Map(); // live TripId -> today's GTFS trip id (they differ around timetable changeovers)
const patternKey = t => `${t.r}|${t.d}|${t.st[0][0]}|${(t.st[0][2] ?? t.st[0][1]) % 86400}`;

async function loadData() {
  network = JSON.parse(await readFile(join(DATA, 'network.json'), 'utf8'));
  timetable = JSON.parse(await readFile(join(DATA, 'timetable.json'), 'utf8'));
  stationNames = new Set(network.stations.map(s => s.name));
  allTrips = new Map(timetable.trips.map(t => [t.id, t]));
  tripsCache = { date: '', body: null, ids: new Set(), byPattern: new Map(), list: [] };
  buildSampleList();
  log(`data loaded: ${network.lines.length} lines, ${network.stations.length} stations, ${timetable.trips.length} trips`);
}

function runBuild() {
  return new Promise((ok, fail) => {
    const p = spawn(process.execPath, [join(ROOT, 'build', 'gtfs-to-json.mjs')], { stdio: 'inherit', env: { ...process.env, DATA_DIR: DATA } });
    p.on('exit', code => code === 0 ? ok() : fail(new Error('build exited ' + code)));
  });
}

function activeServices(date) { // date: Date in "Perth UTC" form
  const d = ymd(date), dow = (date.getUTCDay() + 6) % 7; // Monday = 0
  const set = new Set();
  for (const [id, c] of Object.entries(timetable.calendar)) if (c.days[dow] && d >= c.start && d <= c.end) set.add(id);
  const ex = timetable.exceptions[d];
  if (ex) { ex.add.forEach(s => set.add(s)); ex.remove.forEach(s => set.delete(s)); }
  return set;
}

// Trips running on the current Perth calendar day. Times are seconds since Perth midnight;
// yesterday's after-midnight trips are included with times shifted by -86400.
function todaysTrips() {
  const now = perthNow(), today = ymd(now);
  if (tripsCache.date === today) return tripsCache.body;
  const yest = new Date(now.getTime() - 86400000);
  const sToday = activeServices(now), sYest = activeServices(yest);
  const trips = [];
  for (const t of timetable.trips) {
    if (sToday.has(t.s)) trips.push(t);
    const last = t.st[t.st.length - 1];
    if (sYest.has(t.s) && (last[2] ?? last[1]) > 86400) {
      trips.push({ ...t, st: t.st.map(([i, a, d]) => d === undefined ? [i, a - 86400] : [i, a - 86400, d - 86400]) });
    }
  }
  // The feed sometimes lists the same run twice (under two services): keep one, alias the other.
  const seen = new Map(), dupOf = new Map(), uniq = [];
  for (const t of trips) {
    const k = t.r + '|' + t.st.map(x => x[0] + ':' + (x[2] ?? x[1])).join(',');
    const o = seen.get(k);
    if (o) dupOf.set(t.id, o.id); else { seen.set(k, t); uniq.push(t); }
  }
  const { next, prev } = linkThroughRuns(uniq);
  const byPattern = new Map();
  for (const t of uniq) byPattern.set(patternKey(t), t.id);
  aliases.clear();
  for (const [a, b] of dupOf) aliases.set(a, b);
  const byId = new Map(uniq.map(t => [t.id, t]));
  tripsCache = { date: today, ids: new Set(uniq.map(t => t.id)), byPattern, list: uniq, byId, next, prev,
    body: JSON.stringify({ date: today, trips: uniq.map(({ s, pl, ...t }) => ({ ...t,
      ...(next.has(t.id) && { nx: next.get(t.id) }), ...(prev.has(t.id) && { pv: prev.get(t.id).id, pa: prev.get(t.id).at }) })) }) };
  return tripsCache.body;
}

// Through-running: a Yanchep train reaching Elizabeth Quay carries on as a Mandurah train (and the reverse).
// The feed has no block_id, so a link is inferred: trip B (another line) starts with the same two stops that
// trip A ends with, and B leaves the joining stop 0-6 min after A arrives there. Requiring two shared stops keeps
// lines that merely terminate at the same station (e.g. Armadale and Fremantle at Perth) from being linked.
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
  log(`through-running: linked ${next.size} trips`);
  return { next, prev };
}

// ---------------- live data ----------------
// ONE shared budget for the operator's live endpoint: at most one request every UPSTREAM_MIN_INTERVAL_S
// (default 0 = never; 900 = 15 min is the suggested minimum), made only by the scheduler below. Browsers and other clients never trigger a request:
// every board is built locally from today's timetable + the last known delay of each trip.
// Why: the endpoint rate-limits per IP address (HTTP 429 after ~25 requests in <2 min, block lasted >15 min),
// and while an address is blocked the operator's own Live Train Times page stops working from it too.
const live = new Map();          // tripId -> { delay, cancelled, ncar, series, status, detail, platform, station, at }
const boards = new Map();        // station name -> { at, json } last real board fetched from upstream
const demand = new Map();        // station name -> last time a browser/client asked for it
let lastUpstreamAt = 0, lastUpstreamOk = 0, backoffUntil = 0, backoffMult = 1, upstreamErrors = 0, inflight = false;
// outcome of the last attempt: 'ok' | 'blocked' (HTTP 429) | 'error' (anything else), plus its HTTP status if any
let lastResult = null, lastStatus = null;
const startedAt = Date.now();
const STATE_FILE = () => join(DATA, 'live-state.json');

async function saveState() {
  const state = { lastUpstreamAt, lastUpstreamOk, backoffUntil, backoffMult, lastResult, lastStatus,
    live: [...live], boards: [...boards].map(([n, b]) => [n, { at: b.at, json: b.json }]) };
  try { await writeFile(STATE_FILE() + '.tmp', JSON.stringify(state)); await rename(STATE_FILE() + '.tmp', STATE_FILE()); }
  catch (e) { log('could not save live state:', e.message); }
}
async function loadState() {
  try {
    const s = JSON.parse(await readFile(STATE_FILE(), 'utf8'));
    ({ lastUpstreamAt = 0, lastUpstreamOk = 0, backoffUntil = 0, backoffMult = 1, lastResult = null, lastStatus = null } = s);
    const cutoff = Date.now() - 6 * 3600e3;
    for (const [id, v] of s.live || []) if (v.at > cutoff) live.set(id, v);
    for (const [n, b] of s.boards || []) if (b.at > cutoff) boards.set(n, b);
    log(`restored live state: ${live.size} trips, last upstream request ${lastUpstreamAt ? new Date(lastUpstreamAt).toISOString() : 'never'}`);
  } catch { /* first run */ }
}

async function fetchUpstream(name) {
  inflight = true;
  lastUpstreamAt = Date.now();                       // counts attempts, not just successes
  try {
    const url = `${UPSTREAM}/All/${encodeURIComponent(name)}/false`;
    const res = await fetch(url, { headers: UPSTREAM_HEADERS, signal: AbortSignal.timeout(15000) });
    lastStatus = res.status;
    if (res.status === 429 || res.status >= 500) {
      upstreamErrors++;
      lastResult = res.status === 429 ? 'blocked' : 'error';
      if (res.status === 429) { backoffUntil = Date.now() + 60 * 60e3; backoffMult = Math.min(backoffMult * 2, 4); }
      else backoffUntil = Date.now() + 15 * 60e3;
      log(`upstream ${res.status} for ${name} - no requests until ${new Date(backoffUntil).toISOString()}, then every ${INTERVAL_S * backoffMult / 60} min`);
      return;
    }
    const json = await res.json();
    if (json.result !== 'success') throw new Error('upstream result ' + json.result);
    boards.set(name, { at: Date.now(), json });
    ingest(name, json);
    lastUpstreamOk = Date.now();
    lastResult = 'ok';
    if (backoffMult > 1 && Date.now() - backoffUntil > 3 * 3600e3) backoffMult = 1; // calm for 3 h: back to normal
    log(`upstream ok: ${name}, ${json.data?.StatusDetailList?.length ?? 0} departures`);
  } catch (e) {
    upstreamErrors++;
    lastResult = 'error';
    log(`upstream error for ${name}: ${e.message}`);
  } finally {
    inflight = false;
    for (const [id, v] of live) if (Date.now() - v.at > 6 * 3600e3) live.delete(id);
    saveState();
  }
}

// "01/02/2026 09:13:00" + "09:16" -> delay in seconds (handles midnight wrap)
function delayOf(item) {
  const m = /(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(item.TripStopSchedule || '');
  const d = /^(\d{1,2}):(\d{2})/.exec(item.Departure || '');
  if (!m || !d) return 0;
  const sched = +m[1] * 60 + +m[2], dep = +d[1] * 60 + +d[2];
  let diff = dep - sched;
  if (diff < -720) diff += 1440; else if (diff > 720) diff -= 1440;
  return diff * 60;
}

function ingest(station, json) {
  const now = Date.now();
  for (const it of json.data?.StatusDetailList || []) {
    if (!it.TripId) continue;
    const cancelled = /cancel/i.test(it.StatusDetail || '');
    live.set(resolveTrip(String(it.TripId)), {
      delay: it.IsRealTime ? delayOf(it) : 0, realtime: !!it.IsRealTime, cancelled,
      ncar: +it.Ncar || null, series: it.Series || null, status: it.Status, detail: it.StatusDetail || '',
      platform: it.Platform || null, station, at: now,
    });
  }
}

// Map a live TripId onto today's timetable. Usually identical; around a timetable changeover the live
// system can report the previous timetable's ids, so match on line + direction + first stop + first departure.
function resolveTrip(id) {
  todaysTrips();
  if (tripsCache.ids.has(id)) return id;
  if (aliases.has(id)) return aliases.get(id);
  const old = allTrips.get(id);
  const today = old && tripsCache.byPattern.get(patternKey(old));
  if (today) { aliases.set(id, today); return today; }
  return id;
}

// ---- the scheduler: the only caller of the upstream ----
let sampleList = [], sampleIdx = 0;
function buildSampleList() { // used only when no priority station is set and nobody is asking for a board
  const set = new Set();
  for (const l of network.lines) {
    const n = l.stations.length;
    for (const i of [Math.floor(n / 3), Math.floor(2 * n / 3)]) set.add(network.stations[l.stations[i]].name);
  }
  sampleList = [...set];
  log(INTERVAL_S > 0
    ? `upstream budget: 1 request every ${INTERVAL_S / 60} min; priority: ${PRIORITY.join(', ') || 'none'}`
    : 'upstream disabled (UPSTREAM_MIN_INTERVAL_S=0): timetable only');
}
function pickStation() {
  const now = Date.now();
  const wanted = new Set(PRIORITY.filter(n => stationNames.has(n)));
  for (const [n, t] of demand) if (now - t < 30 * 60e3) wanted.add(n);
  if (wanted.size) return [...wanted].sort((a, b) => (boards.get(a)?.at || 0) - (boards.get(b)?.at || 0))[0];
  return sampleList.length ? sampleList[sampleIdx++ % sampleList.length] : null;
}
function nextAllowedAt() {
  return Math.max(lastUpstreamAt + INTERVAL_S * 1000 * backoffMult, backoffUntil);
}
async function schedulerTick() {
  if (INTERVAL_S <= 0 || inflight || !network) return;
  const s = perthSecs();
  if (s > 1.5 * 3600 && s < 4.5 * 3600) return; // no trains ~01:30-04:30
  if (Date.now() < nextAllowedAt()) return;
  const name = pickStation();
  if (name) await fetchUpstream(name);
}

// ---- boards built locally: timetable + last known delays (+ platform/cars from the last real board) ----
const hhmm = sec => { sec = ((Math.round(sec / 60) * 60) % 86400 + 86400) % 86400; return `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}`; };
function perthStamp(sec) { // seconds since today's Perth midnight -> "dd/MM/yyyy HH:mm:ss" (handles <0 and >24 h)
  const now = perthNow();
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const d = new Date(midnight + Math.round(sec) * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}
const stampOf = ms => perthStamp(((ms / 1000 + PERTH_OFFSET) % 86400)).replace(' ', ' at ');

function buildBoard(name, max = 8) {
  todaysTrips();
  const idx = network.stations.findIndex(s => s.name === name);
  const now = perthSecs();
  const real = boards.get(name);
  const fromReal = new Map();
  for (const it of real?.json?.data?.StatusDetailList || []) fromReal.set(resolveTrip(String(it.TripId)), it);
  const lineName = new Map(network.lines.map(l => [l.id, l.name]));
  const rows = [];
  // corridor|compass direction -> earliest upcoming, not cancelled, train here (arrival or departure). Lines joined
  // by through-running (Yanchep + Mandurah) are one corridor, so at Elizabeth Quay every train heading north makes
  // one "Northbound" panel, whichever line's trip it is.
  const nextBy = new Map();
  const corridor = corridorsOf();
  const finalOf = t => { let f = t; while (tripsCache.next.has(f.id) && tripsCache.byId.has(tripsCache.next.get(f.id))) f = tripsCache.byId.get(tripsCache.next.get(f.id)); return f; };
  const keep = row => {
    const { t, arrival } = row;
    const fin = arrival ? t : finalOf(t);
    row.fin = fin;
    row.dir = dirLabel(t);
    const k = (corridor.get(t.r) || t.r) + '|' + row.dir;
    const o = nextBy.get(k); if (!o || row.dep < o.dep) nextBy.set(k, row);
  };
  for (const t of tripsCache.list) {
    const i = t.st.findIndex(x => x[0] === idx);
    if (i < 0) continue;                                      // not stopping here
    const pv = tripsCache.prev.get(t.id);
    if (pv && i < pv.at) continue;                            // overlap with the train it continues from: listed once
    const L = live.get(t.id) || (pv && live.get(pv.id)), delay = L ? L.delay : 0;
    if (i === t.st.length - 1) {
      // arriving at the end of its trip: only an arrival if the train doesn't carry on as another trip
      if (tripsCache.next.has(t.id) || L?.cancelled) continue;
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
  let newest = real?.at || 0;
  // fields shared by board rows and the "next train" panels, so the two always agree
  const common = ({ t, i, sched, L, delay }) => {
    const r = fromReal.get(t.id);
    if (L && L.at > newest) newest = L.at;
    const cancelled = !!L?.cancelled;
    const nx = tripsCache.byId.get(tripsCache.next.get(t.id));
    return {
      IsRealTime: !!L, TripId: t.id, Destination: r?.Destination || t.h, Pattern: r?.Pattern || '',
      Platform: r?.Platform || t.pl?.[i] || '', LineName: lineName.get(t.r) || '', Ncar: r?.Ncar || (L?.ncar ? String(L.ncar) : ''),
      Series: r?.Series || L?.series || '', Status: !L ? 0 : delay >= 120 || cancelled ? 2 : 1,
      StatusDetail: cancelled ? 'Cancelled' : !L ? 'Scheduled' : delay >= 60 ? `${Math.round(delay / 60)} min delay` : 'On Time',
      TripStopSchedule: perthStamp(sched),
      Source: L ? 'live' : 'timetable', LiveAt: L ? new Date(L.at).toISOString() : null,
      ...(nx && { ContinuesTo: nx.h, ContinuesAs: lineName.get(nx.r) || '' }),
    };
  };
  const list = rows.slice(0, max).map(row => {
    const { IsRealTime, TripId, ...rest } = common(row);
    return { IsRealTime, TripId, Departure: hhmm(row.dep), ...rest };   // same key order as before
  });
  const st = network.stations;
  const nameOf = si => st[si]?.name || '';
  const next = [...nextBy.values()].map(row => {
    const { t, dep, arrival, fin, dir } = row;
    // arrivals: where the whole physical train started (a Yanchep arrival began at Mandurah, via Elizabeth Quay)
    let first = t;
    for (let p = tripsCache.prev.get(first.id); p && tripsCache.byId.has(p.id); p = tripsCache.prev.get(first.id)) first = tripsCache.byId.get(p.id);
    return {
      Kind: arrival ? 'arrival' : 'departure', Direction: dir, Time: hhmm(dep), ...common(row),
      ...(arrival && { Origin: nameOf(first.st[0][0]), ...(first !== t && { Via: nameOf(t.st[0][0]) }) }),
      ...(!arrival && fin !== t && { FinalDestination: fin.h }),
      _sort: (lineName.get(fin.r) || '') + '|' + (arrival ? 0 : 1) + dir,
    };
  }).sort((a, b) => a._sort.localeCompare(b._sort)).map(({ _sort, ...x }) => x);
  return { result: 'success', data: {
    Station: name, Source: 'estimate', LastUpdated: newest ? stampOf(newest) : null,
    LastUpstreamRequest: lastUpstreamAt ? new Date(lastUpstreamAt).toISOString() : null,
    StatusDetailList: list, NextByDirection: next } };
}

// Line id -> corridor id: lines that today's trains run through between share one (the first line id, sorted).
function corridorsOf() {
  if (tripsCache.corridor) return tripsCache.corridor;
  const parent = new Map();
  const find = r => { while (parent.has(r) && parent.get(r) !== r) r = parent.get(r); return r; };
  for (const [a, b] of tripsCache.next) {
    const ra = find(tripsCache.byId.get(a)?.r), rb = find(tripsCache.byId.get(b)?.r);
    if (!ra || !rb || ra === rb) continue;
    const [lo, hi] = [ra, rb].sort();
    parent.set(lo, lo); parent.set(hi, lo);
  }
  const out = new Map();
  for (const l of network.lines) out.set(l.id, find(l.id));
  return (tripsCache.corridor = out);
}

// One fixed compass label per line + GTFS direction, from that direction's longest trip today (so a short run
// such as Claremont -> Perth gets the same label as Fremantle -> Perth).
function dirLabel(t) {
  if (!tripsCache.dirLabel) {
    const longest = new Map();
    for (const x of tripsCache.list) { const k = x.r + '|' + x.d, o = longest.get(k); if (!o || x.st.length > o.st.length) longest.set(k, x); }
    tripsCache.dirLabel = new Map([...longest].map(([k, x]) => [k, compass(x.st[0][0], x.st.at(-1)[0])]));
  }
  return tripsCache.dirLabel.get(t.r + '|' + t.d) || '';
}

// Rough compass direction of travel from station a to station b (dominant axis): "Northbound" etc.
function compass(a, b) {
  const A = network.stations[a], B = network.stations[b];
  if (!A || !B || A.lat == null || B.lat == null) return '';
  const dy = B.lat - A.lat, dx = (B.lon - A.lon) * Math.cos(A.lat * Math.PI / 180);
  return Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? 'Northbound' : 'Southbound') : (dx > 0 ? 'Eastbound' : 'Westbound');
}

// ---------------- daily GTFS refresh at 03:00 Perth ----------------
function scheduleRefresh() {
  const s = perthSecs(), target = 3 * 3600;
  const wait = ((target - s + 86400) % 86400 || 86400) * 1000;
  setTimeout(async () => {
    try { await runBuild(); await loadData(); } catch (e) { log('GTFS refresh failed, keeping old data:', e.message); }
    scheduleRefresh();
  }, wait);
}

// ---------------- HTTP ----------------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}

async function serveFile(res, file, cache = 'no-cache') {
  try {
    const st = await stat(file);
    if (!st.isFile()) throw 0;
    send(res, 200, await readFile(file), TYPES[extname(file)] || 'application/octet-stream', { 'Cache-Control': cache });
  } catch { send(res, 404, 'Not found', 'text/plain'); }
}

const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, '{"error":"method"}');
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { return send(res, 400, '{"error":"bad request"}'); }   // malformed %-escapes must not crash the server
  try {
    if (p === '/healthz') {
      const ok = !!network;
      return send(res, ok ? 200 : 503, JSON.stringify({ ok, version: VERSION, data: network?.generated || null,
        lastUpstreamOk: lastUpstreamOk ? new Date(lastUpstreamOk).toISOString() : null,
        lastUpstreamRequest: lastUpstreamAt ? new Date(lastUpstreamAt).toISOString() : null,
        lastResult, lastStatus,
        nextUpstreamRequest: INTERVAL_S > 0 ? new Date(nextAllowedAt()).toISOString() : null,
        intervalMin: INTERVAL_S / 60 * backoffMult, backoff: Date.now() < backoffUntil, liveTrips: live.size, upstreamErrors }));
    }
    if (!network) return send(res, 503, '{"error":"timetable data is still building"}', undefined, { 'Retry-After': '30' });
    if (p === '/api/trips') return send(res, 200, todaysTrips(), undefined, { 'Cache-Control': 'max-age=300' });
    if (p === '/api/live') {
      const trips = {};
      for (const [id, v] of live) trips[id] = v;
      return send(res, 200, JSON.stringify({ now: Date.now(), startedAt, lastUpstreamOk, lastUpstreamAt, lastResult, lastStatus,
        nextUpstreamAt: INTERVAL_S > 0 ? nextAllowedAt() : null, intervalS: INTERVAL_S * backoffMult,
        backoff: Date.now() < backoffUntil, trips, aliases: Object.fromEntries(aliases) }),
        undefined, { 'Cache-Control': 'no-store' });
    }
    if (p.startsWith('/api/station/')) {
      const name = p.slice('/api/station/'.length);
      if (!stationNames.has(name)) return send(res, 404, JSON.stringify({ error: 'unknown station', hint: 'use the GTFS name, e.g. "Perth Stn"' }));
      demand.set(name, Date.now());   // steers the next scheduled request; never triggers one
      return send(res, 200, JSON.stringify(buildBoard(name)), undefined, { 'Cache-Control': 'no-store' });
    }
    if (p === '/data/network.json') return serveFile(res, join(DATA, 'network.json'), 'max-age=3600');
    // static
    const rel = p === '/' ? 'index.html' : p.slice(1);
    const file = normalize(join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + sep)) return send(res, 403, 'Forbidden', 'text/plain');   // stay inside public/
    return serveFile(res, file);
  } catch (e) {
    log('request failed:', p, e.message);
    send(res, 500, '{"error":"server error"}');
  }
});

// ---------------- start ----------------
server.listen(PORT, () => log(`perth-trains-live ${VERSION} listening on :${PORT}`));
(async () => {
  try {
    if (!existsSync(join(DATA, 'network.json')) || !existsSync(join(DATA, 'timetable.json'))) { log('no timetable data yet - building'); await runBuild(); }
    await loadData();
    await loadState();
  } catch (e) { log('startup data load failed:', e.message); setTimeout(() => process.exit(1), 1000); return; }
  scheduleRefresh();
  setInterval(schedulerTick, 30e3); schedulerTick();
})();
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { server.close(); if (network) await saveState(); process.exit(0); });
