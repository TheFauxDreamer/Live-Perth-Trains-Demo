#!/usr/bin/env node
// Builds the rail network + timetable JSON from the official GTFS feed.
// Zero dependencies: Node built-ins plus the system `unzip` (Alpine/Linux) or `tar` (Windows 10+).
//
// Usage: node build/gtfs-to-json.mjs [path/to/google_transit.zip]
// Without an argument the zip is downloaded from GTFS_URL.
//
// Output (in ./data):
//   network.json   lines (station order + colours) and stations
//   timetable.json rail trips with stop times + service calendar (filtered per day by the server)
//
// Data source: GTFS data is available free of charge from www.transperth.wa.gov.au

import { createReadStream, mkdirSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.DATA_DIR || join(ROOT, 'data');
const GTFS_URL = process.env.GTFS_URL ||
  'https://www.transperth.wa.gov.au/TimetablePDFs/GoogleTransit/Production/google_transit.zip';
const AGENCY = 'WES-RAI';          // Transperth suburban rail (excludes Transwa regional trains)

const log = (...a) => console.log('[gtfs]', ...a);

// ---------- CSV ----------
function parseCsvLine(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

async function eachRow(file, fn) {
  const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  let head = null;
  for await (let line of rl) {
    if (!line) continue;
    if (!head) {
      head = parseCsvLine(line.replace(/^\uFEFF/, '')).map(h => h.trim());
      continue;
    }
    const v = parseCsvLine(line);
    const row = {};
    for (let i = 0; i < head.length; i++) row[head[i]] = (v[i] ?? '').trim();
    fn(row);
  }
}

const r5 = n => Math.round(n * 1e5) / 1e5;
const toSec = t => { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + (s || 0); };

// ---------- main ----------
async function main() {
  mkdirSync(DATA, { recursive: true });
  const tmp = join(DATA, '.gtfs-tmp');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });

  let zip = process.argv[2];
  if (!zip) {
    zip = join(tmp, 'google_transit.zip');
    log('downloading', GTFS_URL);
    const res = await fetch(GTFS_URL, { headers: { 'User-Agent': 'perth-trains-live/1.0 (GTFS build)' } });
    if (!res.ok) throw new Error(`GTFS download failed: HTTP ${res.status}`);
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  }
  log('unzipping');
  const wanted = ['routes.txt', 'trips.txt', 'stops.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt'];
  try { execFileSync('unzip', ['-oq', zip, ...wanted, '-d', tmp], { stdio: 'inherit' }); }
  catch { execFileSync('tar', ['-xf', zip, '-C', tmp, ...wanted], { stdio: 'inherit' }); }
  const f = n => join(tmp, n);

  // routes
  const routes = new Map();
  await eachRow(f('routes.txt'), r => {
    if (r.agency_id === AGENCY && r.route_type === '2') {
      routes.set(r.route_id, {
        id: r.route_id, name: r.route_long_name || r.route_short_name,
        color: '#' + (r.route_color || '666666'), text: '#' + (r.route_text_color || 'FFFFFF'),
      });
    }
  });
  log('rail lines:', [...routes.values()].map(r => r.name).join(', '));

  // trips
  const trips = new Map();
  const services = new Set();
  await eachRow(f('trips.txt'), r => {
    if (!routes.has(r.route_id)) return;
    trips.set(r.trip_id, { id: r.trip_id, route: r.route_id, service: r.service_id, dir: +r.direction_id || 0,
      headsign: r.trip_headsign, stops: [] });
    services.add(r.service_id);
  });
  log('rail trips:', trips.size);

  // stop_times (big file: stream)
  const usedStops = new Set();
  await eachRow(f('stop_times.txt'), r => {
    const t = trips.get(r.trip_id);
    if (!t) return;
    t.stops.push([+r.stop_sequence, r.stop_id, toSec(r.arrival_time), toSec(r.departure_time)]);
    usedStops.add(r.stop_id);
  });

  // stops -> parent stations
  const stops = new Map();
  await eachRow(f('stops.txt'), r => stops.set(r.stop_id, r));
  const stations = new Map(); // parent id -> station
  const platformToStation = new Map();
  for (const sid of usedStops) {
    const s = stops.get(sid);
    const pid = s?.parent_station || sid;
    const p = stops.get(pid) || s;
    platformToStation.set(sid, pid);
    if (!stations.has(pid)) {
      stations.set(pid, { id: pid, name: p.stop_name, lat: r5(+p.stop_lat), lon: r5(+p.stop_lon), code: p.iptiscode || '', lines: new Set() });
    }
  }

  // index stations
  const stationList = [...stations.values()].sort((a, b) => a.name.localeCompare(b.name));
  const stIdx = new Map(stationList.map((s, i) => [s.id, i]));

  // compact trips
  const outTrips = [];
  for (const t of trips.values()) {
    if (!t.stops.length) continue;
    t.stops.sort((a, b) => a[0] - b[0]);
    const st = t.stops.map(([, sid, arr, dep]) => {
      const pid = platformToStation.get(sid);
      stations.get(pid).lines.add(t.route);
      return arr === dep ? [stIdx.get(pid), arr] : [stIdx.get(pid), arr, dep];
    });
    // platform per stop, from the platform stop's name ("Joondalup Stn Platform 1" -> "1"); used for locally built boards
    const pl = t.stops.map(([, sid]) => (/Platform\s+(\S+)/i.exec(stops.get(sid)?.stop_name || '') || [])[1] || '');
    outTrips.push({ id: t.id, r: t.route, s: t.service, d: t.dir, h: t.headsign.replace(/ Stn$/, ''), st, pl });
  }

  // calendar
  const calendar = {}, exceptions = {};
  await eachRow(f('calendar.txt'), r => {
    if (!services.has(r.service_id)) return;
    calendar[r.service_id] = { days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(d => +r[d]),
      start: r.start_date, end: r.end_date };
  });
  await eachRow(f('calendar_dates.txt'), r => {
    if (!services.has(r.service_id)) return;
    (exceptions[r.date] ||= { add: [], remove: [] })[r.exception_type === '1' ? 'add' : 'remove'].push(r.service_id);
  });

  // lines: station order taken from the trip with the most stops in direction 0
  // (the browser draws a schematic map from this order, so GTFS shapes are not needed)
  const lines = [];
  for (const r of routes.values()) {
    const rt = outTrips.filter(t => t.r === r.id);
    if (!rt.length) continue;
    const longest = rt.filter(t => t.d === 0).sort((a, b) => b.st.length - a.st.length)[0] || rt[0];
    lines.push({ ...r, stations: longest.st.map(s => s[0]) });
  }
  lines.sort((a, b) => a.name.localeCompare(b.name));

  const network = {
    generated: new Date().toISOString(),
    attribution: 'Timetable data is available free of charge from www.transperth.wa.gov.au',
    lines,
    stations: stationList.map(s => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, code: s.code, lines: [...s.lines] })),
  };
  const timetable = { generated: network.generated, calendar, exceptions, trips: outTrips };

  // atomic writes
  const w = (name, obj) => { const p = join(DATA, name); writeFileSync(p + '.tmp', JSON.stringify(obj)); renameSync(p + '.tmp', p); };
  w('network.json', network);
  w('timetable.json', timetable);
  rmSync(tmp, { recursive: true, force: true });
  log(`done: ${lines.length} lines, ${stationList.length} stations, ${outTrips.length} trips`);
}

main().catch(e => { console.error('[gtfs] FAILED:', e.message); process.exit(1); });
