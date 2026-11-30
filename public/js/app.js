// Perth Trains Live - app wiring. Plain ES modules, no framework.
import { buildSchematic, shortName, pointAt, U } from './schematic.js';
import { MetroMap } from './map.js';
import { Board } from './board.js';
import { trainState, perthSeconds, perthDate, fmtTime } from './positions.js';
import { TripView } from './trip.js';
import { clock } from './clock.js';

const LIVE_POLL_MS = 15000;
const KIOSK = new URLSearchParams(location.search).has('kiosk');
const IDLE_RESET_MS = 120000;
if (KIOSK) document.documentElement.classList.add('kiosk');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Animation: positions are recomputed every frame; the drawn train eases towards its computed spot along the
// line (SMOOTH_TAU, seconds), so a new delay makes it glide rather than jump. Heading eases faster.
const SMOOTH_TAU = 0.6, TURN_TAU = 0.25;
// Markers are moved by browser animations one step at a time (see MetroMap.updateTrains): each frame also
// works out where every train will be MOVE_STEP_S from now, which is where its next animation ends.
const MOVE_STEP_S = 1;

const $ = s => document.querySelector(s);
const state = { network: null, schem: null, trips: [], byId: new Map(), tripsDate: '', live: {}, liveOk: 0, liveFail: 0,
  selectedTrip: null, states: new Map() };
const display = new Map();   // train key -> { line, dist, ang, ox, oy } what is drawn
let active = [], lastFrame = 0, activeAt = 0;   // activeAt: the (clock) Perth second active[] was built for

// Black or white text on a line colour, whichever has more contrast (WCAG). The feed's own text colours put white on
// the light lines (Yanchep olive 3.3:1, Airport teal 2.1:1), below the 4.5:1 needed for the bands' small bold text.
function inkOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#fff';
  const lum = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  return (lum + 0.05) / 0.05 >= 1.05 / (lum + 0.05) ? '#000' : '#fff';
}
// ---------- Display menu: colour scheme (Classic / Subway / Green) and mode (Auto / Light / Dark) ----------
// index.html applies the choice before first paint; this keeps <html data-scheme/data-mode> in step afterwards,
// saves the choice on this device (localStorage) and follows the device setting while the mode is Auto.
const DISPLAY_KEY = 'ptl-display';
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
function applyDisplay(scheme, mode, save, map = document.documentElement.dataset.map || 'schematic', geoOff = []) {
  const d = document.documentElement;
  d.dataset.scheme = scheme;
  d.dataset.modePref = mode;
  d.dataset.mode = mode === 'auto' ? (darkQuery.matches ? 'dark' : 'light') : mode;
  const layoutChanged = d.dataset.map !== map;
  d.dataset.map = map;
  d.dataset.geoOff = geoOff.join(' ');           // geography layers switched off (pure CSS)
  if (layoutChanged) useLayout(map);
  else state.map?.declutter();                     // a layer of names came or went
  if (!save) return;
  try { localStorage.setItem(DISPLAY_KEY, JSON.stringify({ scheme, mode, map, geoOff })); } catch {}
  // a choice made here beats ?scheme= / ?mode= / ?map= in the address, so drop them
  const url = new URL(location.href);
  if (['scheme', 'mode', 'map'].some(k => url.searchParams.has(k))) {
    for (const k of ['scheme', 'mode', 'map']) url.searchParams.delete(k);
    history.replaceState(null, '', url);
  }
}
const geoOffNow = () => (document.documentElement.dataset.geoOff || '').split(' ').filter(Boolean);
function setupDisplay() {
  const btn = $('#display-btn'), menu = $('#display-menu');
  const d = document.documentElement;
  const sync = () => {
    menu.elements.scheme.value = d.dataset.scheme || 'classic';
    menu.elements.mode.value = d.dataset.modePref || 'auto';
    menu.elements.map.value = d.dataset.map || 'schematic';
    const off = geoOffNow();
    for (const c of menu.querySelectorAll('input[name="geo"]')) c.checked = !off.includes(c.value);
    $('#geo-layers').hidden = menu.elements.map.value !== 'geo';
  };
  const open = on => { menu.hidden = !on; btn.setAttribute('aria-expanded', on); if (on) sync(); };
  btn.addEventListener('click', e => { e.stopPropagation(); open(menu.hidden); });
  menu.addEventListener('click', e => e.stopPropagation());
  menu.addEventListener('change', () => {
    const off = [...menu.querySelectorAll('input[name="geo"]')].filter(c => !c.checked).map(c => c.value);
    applyDisplay(menu.elements.scheme.value, menu.elements.mode.value, true, menu.elements.map.value, off);
    $('#geo-layers').hidden = menu.elements.map.value !== 'geo';
  });
  menu.addEventListener('submit', e => e.preventDefault());
  document.addEventListener('click', () => open(false));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { open(false); btn.focus(); } });
  darkQuery.addEventListener?.('change', () => { if ((d.dataset.modePref || 'auto') === 'auto') applyDisplay(d.dataset.scheme, 'auto', false, d.dataset.map, geoOffNow()); });
  closeDisplay = () => open(false);
  sync();
}
let closeDisplay = () => {};
setupDisplay();

async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.json();
}

async function init() {
  try {
    state.network = await getJSON('data/network.json');
  } catch {
    $('#live-text').textContent = 'Timetable loading on server…';
    setTimeout(init, 10000);
    return;
  }
  state.layout = document.documentElement.dataset.map === 'geo' ? 'geo' : 'schematic';
  state.schem = buildSchematic(state.network, { layout: state.layout });
  const lineByName = new Map(state.schem.lines.map(l => [l.name, l]));
  state.lineById = new Map(state.schem.lines.map(l => [l.id, l]));

  const map = new MetroMap($('#map'), state.schem, { onStation: selectStation, onTrain: selectTrain });
  state.map = map;
  if (KIOSK) map.markerScale = 1.6;
  map.moveStepMs = MOVE_STEP_S * 1000;
  map.reduceMotion = reduceMotion;
  map.onView = () => positionPopover();
  state.board = new Board($('#board'), {
    lineColor: n => lineByName.get(n)?.color || 'var(--ink-3)',
    lineText: n => inkOn(lineByName.get(n)?.color),   // black or white, whichever reads better on that line colour
    onTrip: id => selectTrain(id, true),
  });
  state.board.compact = KIOSK;
  state.trip = new TripView($('#trip'), {
    stations: state.network.stations, lineById: state.lineById, liveFor,
    onBack: () => clearTrain(), backLabel: () => shortName(state.board.station || 'Departures'),
  });

  // station picker: a plain drop-down of every station on the map, A-Z, filled in as soon as the network loads
  const names = state.network.stations.filter((s, i) => state.schem.pos.has(i)).map(s => s.name);
  const sel = $('#station-select');
  const sorted = names.slice().sort((a, b) => shortName(a).localeCompare(shortName(b)));
  sel.replaceChildren(
    Object.assign(document.createElement('option'), { value: '', textContent: 'Choose a station…', disabled: true, selected: true }),
    ...sorted.map(n => Object.assign(document.createElement('option'), { value: n, textContent: shortName(n) })));
  sel.disabled = false;
  sel.addEventListener('change', () => { if (sel.value) selectStation(sel.value, true); });

  // line chips
  const chips = state.schem.lines.slice().sort((a, b) => a.key.localeCompare(b.key)).map(l => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.setAttribute('aria-pressed', 'true');
    b.innerHTML = `<i style="background:${l.color}"></i>${l.key}`;
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', on); map.setLineVisible(l.name, on);
    });
    return b;
  });
  $('#line-chips').replaceChildren(...chips);

  $('#zoom-in').onclick = () => map.zoom(1 / 1.4);
  $('#zoom-out').onclick = () => map.zoom(1.4);
  $('#zoom-fit').onclick = () => map.fit();
  $('#map').addEventListener('click', () => { $('#popover').hidden = true; });   // the train stays selected
  document.addEventListener('keydown', e => { if (e.key === 'Escape') clearTrain(); });

  await loadTrips();
  await pollLive();
  setInterval(pollLive, LIVE_POLL_MS);
  setInterval(slowTick, 1000); slowTick();
  setInterval(refreshActive, 5000);
  // the demo can jump or speed up time: catch up at once (never fires in the normal app)
  addEventListener('ptl-clock', () => { pollLive(); refreshActive(); status(); slowTick(); frame(performance.now()); });
  if (reduceMotion) setInterval(() => frame(performance.now()), 2000);
  else requestAnimationFrame(function loop(ts) { frame(ts); requestAnimationFrame(loop); });
  frame(performance.now());

  const params = new URLSearchParams(location.search);
  const find = q => names.find(n => shortName(n).toLowerCase() === q.trim().toLowerCase().replace(/ stn$/, ''));
  const start = params.get('station') && find(params.get('station'));
  // ?fit=Joondalup,Perth  frames those stations (handy for a wall screen)
  const fitNames = (params.get('fit') || '').split(',').map(find).filter(Boolean);
  const home = state.home = () => {
    if (fitNames.length) map.fitPoints(fitNames.map(n => state.schem.pos.get(state.network.stations.findIndex(s => s.name === n))));
    else if (start) { const p = state.schem.pos.get(state.network.stations.findIndex(s => s.name === start)); map.focus(p.x, p.y, focusUnits()); }
    else if (innerWidth < 820) map.focus(0, 0, state.layout === 'geo' ? 16 : 9);
    else map.fit();
  };
  if (start) selectStation(start);
  home();
  addEventListener('resize', () => { if (!touchedAt) home(); });

  // ?kiosk  wall-screen mode (e.g. a dashboard panel on a wall tablet): after 2 min without a touch,
  // close any popover and go back to the home view, like a visitor page should.
  if (KIOSK) {
    const touched = () => { touchedAt = Date.now(); };
    for (const ev of ['pointerdown', 'wheel', 'keydown']) addEventListener(ev, touched, { passive: true });
    setInterval(() => {
      if (touchedAt && Date.now() - touchedAt > IDLE_RESET_MS) {
        touchedAt = 0; clearTrain(); closeDisplay(); home();
        if (start && state.board.station !== start) selectStation(start);
      }
    }, 5000);
  }
}
let touchedAt = 0;
// How much map (in units of U) a station close-up shows; the geographic map is drawn larger (about 1.5 km per U)
const focusUnits = () => (innerWidth < 820 ? 7 : 12) * (state.layout === 'geo' ? 1.8 : 1);

// Switch between the schematic and the geographic map (Display menu). Lines, trains and the selection carry over.
function useLayout(kind) {
  kind = kind === 'geo' ? 'geo' : 'schematic';
  if (!state.map || state.layout === kind) return;
  state.layout = kind;
  state.schem = buildSchematic(state.network, { layout: kind });
  state.lineById = new Map(state.schem.lines.map(l => [l.id, l]));
  if (state.trip) state.trip.d.lineById = state.lineById;
  display.clear();                                  // drawn positions belong to the old layout
  state.map.setSchematic(state.schem);
  if (state.selectedTrip) selectTrain(state.selectedTrip);
  frame(performance.now());
  if (!state.selectedTrip) state.home?.();
}

async function loadTrips() {
  try {
    const j = await getJSON('api/trips');
    state.trips = j.trips; state.tripsDate = j.date;
    state.byId = new Map(j.trips.map(t => [t.id, t]));
    // A through-running train (Yanchep <-> Mandurah) is one physical train made of two linked trips:
    // both halves share one key, so one marker carries on across the join.
    for (const t of j.trips) { let r = t; while (r.pv && state.byId.has(r.pv)) r = state.byId.get(r.pv); t.key = r.id; }
    display.clear();
    refreshActive();
  } catch { setTimeout(loadTrips, 30000); }
}

// Last known delay for a trip; the second half of a through train takes the first half's report.
const liveFor = t => state.live[t.id] || (t.pv && state.live[t.pv]) || null;
const depAt = (t, i) => t.st[i][2] ?? t.st[i][1];

// Trips that could be on the map in the next few seconds (cheap pre-filter so each frame does little work).
function refreshActive() {
  const now = activeAt = perthSeconds();
  active = state.trips.filter(t => {
    const d = liveFor(t)?.delay || 0;
    return now - d > depAt(t, 0) - 300 && now - d < t.st[t.st.length - 1][1] + 900;
  });
}

// Hand-over at the join: the first half waits at Elizabeth Quay / Perth Underground until the second half
// leaves it; the second half only appears from there on.
function linkOpts(t) {
  const o = {};
  const nx = t.nx && state.byId.get(t.nx);
  if (nx) o.holdUntil = depAt(nx, nx.pa ?? 1);
  if (t.pv) o.showFrom = depAt(t, t.pa ?? 1);
  return o;
}

async function pollLive() {
  try {
    const j = await getJSON('api/live');
    state.live = j.trips; state.aliases = j.aliases || {}; state.intervalS = j.intervalS; state.liveOk = Date.now();
    state.upstreamOk = j.lastUpstreamOk; state.upstreamAt = j.lastUpstreamAt; state.lastResult = j.lastResult; state.lastStatus = j.lastStatus; state.nextAt = j.nextUpstreamAt; state.backoff = j.backoff; state.serverStart = j.startedAt;
    state.liveFail = 0;
  } catch { state.liveFail++; }
  status();
}

function status() {
  const dot = $('#live-dot'), txt = $('#live-text'), banner = $('#banner');
  if (window.PTL_DEMO) {   // static demo: no server, so no live-data status to report
    dot.className = 'dot ok'; txt.textContent = window.PTL_DEMO.statusText(); $('#last-fetch').textContent = '';
    banner.hidden = true; return;
  }
  // Live data is fetched at most every 15 min by design, so "fresh" means within two fetch intervals.
  const age = state.upstreamOk ? (clock.now() - state.upstreamOk) / 1000 : Infinity;
  const interval = state.intervalS ?? 900;   // 0 = live data switched off (timetable only)
  const asOf = state.upstreamOk ? fmtTime(perthSeconds(state.upstreamOk)) : null;
  // outcome of the server's last attempt; older servers don't report it, so infer: an attempt after the last success failed
  const result = state.lastResult ?? (state.upstreamAt
    ? (state.upstreamOk && state.upstreamOk >= state.upstreamAt ? 'ok' : 'failed') : null);
  const failed = result && result !== 'ok';
  let cls = 'ok', msg = `Live data ${asOf}`;
  if (state.liveFail >= 2) { cls = 'bad'; msg = 'Offline'; }
  else if (!interval && !state.upstreamOk) { cls = 'wait'; msg = 'Timetable only'; }
  else if (!state.upstreamOk && result === 'blocked') { cls = 'blocked'; msg = 'Timetable · live data blocked'; }
  else if (!state.upstreamOk && failed) { cls = 'blocked'; msg = 'Timetable · live data unavailable'; }
  else if (!state.upstreamOk) { cls = 'wait'; msg = 'Timetable · waiting for live data'; }
  else if (failed || state.backoff || age > interval * 2 + 300) { cls = 'warn'; msg = `Live data ${asOf} · paused`; }
  dot.className = 'dot ' + (cls === 'blocked' ? 'warn' : cls);
  txt.textContent = msg;
  // subtle: when the server last asked the operator, whether it worked, and when it will try next
  const fetchEl = $('#last-fetch');
  const when = state.upstreamAt ? fmtTime(perthSeconds(state.upstreamAt)) : '';
  const next = state.nextAt ? fmtTime(perthSeconds(state.nextAt)) : '';
  fetchEl.textContent = !state.upstreamAt ? ''
    : result === 'ok' ? `Last fetch ${when} ✓${next ? ` · next ${next}` : ''}`
    : `${state.upstreamOk ? `Last good fetch ${asOf}` : 'No good fetch yet'} · ${when} ${result === 'blocked' ? 'blocked' : 'failed'}${next ? ` · retry ${next}` : ''}`;
  fetchEl.classList.toggle('failed', !!failed);
  fetchEl.title = result === 'blocked'
    ? 'The live service refused the request (HTTP 429, too many requests from this network). The server waits and retries by itself.'
    : failed ? `The last request to the live service failed${state.lastStatus ? ` (HTTP ${state.lastStatus})` : ''}. The server retries by itself.`
    : 'The server asks the live service at most once every 15 minutes';
  banner.hidden = cls !== 'bad' && cls !== 'warn';
  banner.textContent = cls === 'bad' ? "Can't reach the server. Positions shown from the timetable only."
    : `Live updates are paused (last at ${asOf}). Trains are placed from the timetable and their last known delays.`;
}

// ---------- animation ----------
function frame(ts) {
  if (!state.map) return;
  const dt = lastFrame ? Math.min((ts - lastFrame) / 1000, 5) : 5;
  lastFrame = ts;
  const now = perthSeconds();
  // time sped up in the demo: the one-second marker animations already smooth the motion
  const k = reduceMotion || clock.speed !== 1 ? 1 : 1 - Math.exp(-dt / SMOOTH_TAU);
  if (Math.abs(now - activeAt) > 60) refreshActive();   // keeps up when time runs faster than real time
  const kTurn = reduceMotion ? 1 : 1 - Math.exp(-dt / TURN_TAU);
  const st = state.network.stations;
  const states = new Map();
  for (const t of active) {
    const line = state.lineById.get(t.r);
    if (!line) continue;
    const live = liveFor(t);
    const s = trainState(t, line, now, live, linkOpts(t));
    if (!s) continue;
    if (states.has(t.key) && !t.pv) continue;          // at the hand-over instant the second half wins

    let d = display.get(t.key);
    if (!d || d.line !== line || dt >= 5) {
      // new train, a through train switching lines, or the tab was asleep: place it, and glide sideways from
      // where it was drawn (at the join the two lines' bands sit a few pixels apart)
      const p = pointAt(line, s.dist);
      const old = d && d.line !== line ? pointAt(d.line, d.dist) : null;
      d = { line, dist: s.dist, ang: d?.ang ?? p.angle + (s.dir < 0 ? 180 : 0),
        ox: old && dt < 5 ? old.x - p.x : 0, oy: old && dt < 5 ? old.y - p.y : 0 };
      display.set(t.key, d);
    } else {
      const gap = s.dist - d.dist;
      d.dist = Math.abs(gap) > U * 6 ? s.dist : d.dist + gap * k;   // far off (e.g. a big new delay): jump
    }
    d.ox *= 1 - k; d.oy *= 1 - k;
    const p = pointAt(line, d.dist);
    const want = p.angle + (s.dir < 0 ? 180 : 0);
    d.ang += ((((want - d.ang) % 360) + 540) % 360 - 180) * kTurn;   // shortest turn

    const where = s.at != null ? 'at ' + shortName(st[s.at].name) : s.next != null ? 'to ' + shortName(st[s.next].name) : '';
    // one step ahead, straight from the timetable (+ delay): the end point of the marker's next animation
    const ahead = trainState(t, line, now + MOVE_STEP_S * clock.speed, live, linkOpts(t));
    const q = ahead ? pointAt(line, ahead.dist) : null;
    Object.assign(s, { x: p.x + d.ox, y: p.y + d.oy, fx: q ? q.x : p.x, fy: q ? q.y : p.y,
      angle: d.ang, id: t.key, trip: t, live, line: line.name, color: line.color,
      aria: `${line.key} line train to ${finalTrip(t).h}, ${where}, ${s.status === 'late' ? Math.round(s.delay / 60) + ' minutes late' : s.status === 'ontime' ? 'on time' : 'timetable estimate'}` });
    states.set(t.key, s);
  }
  for (const key of display.keys()) if (!states.has(key)) display.delete(key);
  state.states = states;
  state.map.selectedTrain = state.selectedTrip;
  state.map.updateTrains(states);
  if (state.selectedTrip && !$('#popover').hidden) positionPopover();
}

function slowTick() {
  if (!state.map) return;
  if (state.tripsDate && state.tripsDate !== perthDate() && perthSeconds() > 300) { state.tripsDate = ''; loadTrips(); }
  $('#clock').textContent = fmtTime(perthSeconds());
  $('#train-count').textContent = `${state.states.size} trains running`;
  if (state.selectedTrip && !$('#popover').hidden) renderPopover();
  if (state.trip.open) state.trip.render();
}

const finalTrip = t => { let f = t; while (f.nx && state.byId.has(f.nx)) f = state.byId.get(f.nx); return f; };

// ---------- selection ----------
function selectStation(name, focus = false) {
  if (state.trip.open) clearTrain();
  state.map.selectStation(name);
  state.board.show(name);
  const url = new URL(location.href); url.searchParams.set('station', shortName(name)); history.replaceState(null, '', url);
  $('#station-select').value = name;
  if (focus) {
    const si = state.network.stations.findIndex(s => s.name === name);
    const p = state.schem.pos.get(si);
    if (p) state.map.focus(p.x, p.y, focusUnits());
  }
  if (innerWidth < 820 && !focus) $('#board').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
}

// A train chosen on the board or the map: highlight it and its route, and list its stops with estimated times.
function selectTrain(id) {
  id = String(id);
  id = state.aliases?.[id] || id;
  const trip = state.byId.get(id);
  if (!trip) { flash('No timetable found for that train.'); return; }
  const key = trip.key;                           // a board row names a trip; the map shows its whole train
  const chain = [state.byId.get(key) || trip];
  while (chain.at(-1).nx && state.byId.has(chain.at(-1).nx)) chain.push(state.byId.get(chain.at(-1).nx));
  state.selectedTrip = key;
  $('#board').hidden = true;
  state.trip.show(chain);
  state.map.highlightRoute(chain.map((t, n) => {
    const line = state.lineById.get(t.r), from = n === 0 ? 0 : (t.pa ?? 1);
    return { line, d0: line.cum[line.index.get(t.st[from][0])], d1: line.cum[line.index.get(t.st.at(-1)[0])] };
  }));
  frame(performance.now());
  const s = state.states.get(key);
  // bring the train into view (or, if it hasn't set off yet, its first station); keep the zoom
  const p = s || state.schem.pos.get(chain[0].st[0][0]);
  if (p && !inView(p.x, p.y)) state.map.panTo(p.x, p.y);
  if (s) renderPopover(true); else $('#popover').hidden = true;
  if (innerWidth < 820) $('#trip').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
}

function clearTrain() {
  state.selectedTrip = null;
  $('#popover').hidden = true;
  if (state.trip?.open) { state.trip.hide(); $('#board').hidden = false; state.board.fit(); }
  state.map?.clearRoute();
}
const closePopover = clearTrain;

function inView(x, y) {
  const v = state.map.view, mx = v.w * 0.1, my = v.h * 0.1;
  return x > v.x + mx && x < v.x + v.w - mx && y > v.y + my && y < v.y + v.h - my;
}

function renderPopover(force) {
  const pop = $('#popover'), s = state.states.get(state.selectedTrip);
  if (!s) { if (!force) { pop.hidden = true; } return; }
  const st = state.network.stations, line = state.lineById.get(s.trip.r);
  const fin = finalTrip(s.trip), finLine = state.lineById.get(fin.r);
  const from = s.trip.pv && state.byId.get(s.trip.pv);
  const nextName = s.next != null ? shortName(st[s.next].name) : '—';
  const pill = s.status === 'late' ? `<span class="pill late">${Math.round(s.delay / 60)} min late</span>`
    : s.status === 'ontime' ? '<span class="pill ontime">On time</span>' : '<span class="pill sched">Timetable estimate</span>';
  const through = fin !== s.trip ? `<p class="through">Continues as <span class="bullet" style="--c:${finLine.color}"></span>${esc(finLine.key)} line to ${esc(fin.h)}</p>`
    : from ? `<p class="through">Ran through from the ${esc(state.lineById.get(from.r)?.key || '')} line</p>` : '';
  const html = `<button class="close" aria-label="Close">×</button>
    <h3><span class="bullet" style="--c:${line.color}"></span>To ${esc(fin.h)}</h3>
    <p class="sub">${esc(line.key)} line ${pill}</p>
    ${through}
    <dl>
      <dt>${s.at != null ? 'At' : 'Next'}</dt><dd>${esc(s.at != null ? shortName(st[s.at].name) : nextName)}</dd>
      <dt>${s.at != null ? 'Departs' : 'Arrives'}</dt><dd>${fmtTime(s.nextTime)}</dd>
      ${s.live?.ncar ? `<dt>Train</dt><dd>${s.live.ncar} cars${s.live.series ? ' · ' + esc(s.live.series) + '-series' : ''}</dd>` : ''}
      ${s.live ? `<dt>Last report</dt><dd>${esc(shortName(s.live.station))}, ${fmtTime(perthSeconds(s.live.at))}${s.stale ? ' <span class="asof">(old)</span>' : ''}</dd>` : ''}
    </dl>`;
  if (pop.dataset.html !== html) { pop.innerHTML = html; pop.dataset.html = html; pop.querySelector('.close').onclick = e => { e.stopPropagation(); pop.hidden = true; }; }
  pop.hidden = false;
  positionPopover();
}

function positionPopover() {
  const pop = $('#popover'), s = state.states.get(state.selectedTrip);
  if (pop.hidden || !s) return;
  const [x, y] = state.map.toScreen(s.x, s.y);
  const wrap = pop.parentElement.getBoundingClientRect();
  const w = pop.offsetWidth, h = pop.offsetHeight;
  const cx = Math.min(Math.max(x, w / 2 + 8), wrap.width - w / 2 - 8);
  const below = y - h - 20 < 0;
  pop.style.left = cx + 'px';
  pop.style.top = (below ? y + h + 20 : y) + 'px';
}

let flashTimer;
function flash(msg) {
  const b = $('#banner'); b.hidden = false; b.textContent = msg;
  clearTimeout(flashTimer); flashTimer = setTimeout(status, 5000);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

init();
