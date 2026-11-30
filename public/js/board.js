// Station departure board (classic platform display style).
import { shortName, lineKey } from './schematic.js';
import { perthSeconds, fmtTime, fmtTimeHtml, hmToSec, isStale } from './positions.js';
import { clock } from './clock.js';

const REFRESH_MS = 30000;
const TICK_MS = 15000;      // countdowns re-drawn from the last data between fetches
const KIOSK_MAX_TILES = 4;  // wall screen: a hub like Perth has 8+ directions; keep room for the list

// Minutes from now until an "HH:MM" time (wraps around midnight).
function minsUntil(hm, now = perthSeconds()) {
  const [h, m] = String(hm || '').split(':').map(Number);
  let mins = Math.round(((h * 3600 + m * 60) - now) / 60);
  if (mins < -720) mins += 1440; else if (mins > 720) mins -= 1440;
  return mins;
}
const schedOf = it => (it.TripStopSchedule || '').slice(11, 16);

// Status pill shared by the list rows and the next-train tiles.
function pillHtml(it) {
  const cancelled = /cancel/i.test(it.StatusDetail || '');
  const late = it.Status === 2 && !cancelled;
  const cls = cancelled ? 'cancel' : late ? 'late' : it.IsRealTime ? 'ontime' : 'sched';
  // a live report older than 30 min is still the best guess, but marked as old
  const old = it.LiveAt && isStale({ at: it.LiveAt });
  const oldTitle = old ? ` title="Reported at ${fmtTime(perthSeconds(Date.parse(it.LiveAt)))}; may be out of date"` : '';
  return { cancelled, late, html: `<span class="pill ${cls}${old ? ' stale' : ''}"${oldTitle}>${esc(it.StatusDetail || (it.IsRealTime ? 'On time' : 'Scheduled'))}</span>` };
}

export class Board {
  constructor(root, { lineColor, lineText = () => '#fff', onTrip }) {
    this.root = root; this.lineColor = lineColor; this.lineText = lineText; this.onTrip = onTrip;
    this.title = root.querySelector('#board-title');
    this.updated = root.querySelector('#board-updated');
    this.next = root.querySelector('#board-next');
    this.table = root.querySelector('#deps');
    this.tbody = this.table.querySelector('tbody');
    this.empty = root.querySelector('#board-empty');
    this.station = null; this.timer = null; this.data = null; this.loadedAt = 0; this.renderedAt = 0;
    addEventListener('ptl-clock', () => { if (this.station) this.load(); });   // demo jumped or changed speed
    // the wall screen's frame can change size after load (e.g. a dashboard panel settling): re-fit the rows when it does
    if (window.ResizeObserver) new ResizeObserver(() => this.fit()).observe(root);
  }

  async show(name) {
    this.station = name;
    this.data = null;
    this.title.textContent = shortName(name);
    this.updated.textContent = 'Loading…';
    this.next.replaceChildren();
    clearInterval(this.timer);
    await this.load();
    // reload every REFRESH_MS and redraw every TICK_MS of clock time (the same as real time, except in the demo)
    this.timer = setInterval(() => {
      const t = clock.now();
      if (Math.abs(t - this.loadedAt) >= REFRESH_MS) this.load();
      else if (this.data && Math.abs(t - this.renderedAt) >= TICK_MS) this.render();
    }, 1000);
  }

  async load() {
    const name = this.station;
    this.loadedAt = clock.now();
    try {
      const res = await fetch('api/station/' + encodeURIComponent(name), { cache: 'no-store' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.status);
      const json = await res.json();
      if (name !== this.station) return;
      this.data = json.data;
      this.render();
    } catch (e) {
      if (name !== this.station) return;
      this.updated.textContent = 'Live board unavailable';
      if (!this.data) { this.table.hidden = true; this.empty.hidden = false; this.empty.textContent = 'Couldn\'t load live departures. Retrying…'; }
    }
  }

  render() {
    this.renderedAt = clock.now();
    const list = this.data?.StatusDetailList || [];
    // boards are built by the server from the timetable + last known delays; LastUpdated = newest live info used
    const upd = (this.data?.LastUpdated || '').split(' at ')[1] || '';
    this.updated.textContent = upd ? 'Live data ' + fmtTime(hmToSec(upd.slice(0, 5))) : 'Timetable';
    const now = perthSeconds();
    const shown = this.renderNext(now);   // trip ids already in a tile: not repeated in the list
    const minsTo = it => minsUntil(it.Departure || schedOf(it), now);
    // cached data can hold trains that have left
    const upcoming = list.filter(it => minsTo(it) >= -1 && !shown.has(String(it.TripId)));
    if (!upcoming.length) {
      this.table.hidden = true; this.empty.hidden = false;
      this.empty.textContent = shown.size ? 'No other departures in the next while.' : 'No departures in the next while.';
      this.tbody.replaceChildren();
      this.fit();
      return;
    }
    this.table.hidden = false; this.empty.hidden = true;
    const rows = upcoming.map(it => {
      const sched = schedOf(it);
      const dep = it.Departure || sched;
      const mins = minsTo(it);
      const { cancelled, late, html: pillTag } = pillHtml(it);
      const color = this.lineColor(it.LineName);
      const tr = document.createElement('tr');
      tr.className = 'row' + (cancelled ? ' cancelled' : '');
      tr.tabIndex = 0;
      tr.dataset.trip = it.TripId;
      const lines = `${esc(lineKey(it.LineName || ''))}${it.ContinuesAs ? ' → ' + esc(lineKey(it.ContinuesAs)) : ''}${it.Ncar ? ' · ' + esc(it.Ncar) + ' cars' : ''}${it.Pattern ? ' · ' + esc(it.Pattern) : ''}`;
      // compact (wall screen): one destination = where the train finally goes, one detail line
      const destCell = this.compact
        ? `<span class="dest"><span class="bullet" style="--c:${color}"></span>To ${esc(shortName(it.ContinuesTo || it.Destination || ''))}</span>
           <span class="meta">${it.ContinuesTo ? 'via ' + esc(shortName(it.Destination || '')) + ' · ' : ''}${lines}</span>`
        : `<span class="dest"><span class="bullet" style="--c:${color}"></span>To ${esc(shortName(it.Destination || ''))}</span>
           ${it.ContinuesTo ? `<span class="then">then <span class="bullet" style="--c:${this.lineColor(it.ContinuesAs)}"></span>${esc(shortName(it.ContinuesTo))}</span>` : ''}
           <span class="meta">${lines}</span>`;
      tr.innerHTML = `
        <td class="time">${fmtTimeHtml(hmToSec(dep))}${late && sched && sched !== dep ? `<s>${fmtTime(hmToSec(sched))}</s>` : ''}<span class="mins">${mins <= 0 ? 'now' : mins + ' min'}</span></td>
        <td>${destCell}</td>
        <td class="plat">${it.Platform ? `<span class="plat-box">${esc(it.Platform)}</span>` : '–'}</td>
        <td>${pillTag}</td>`;
      tr.addEventListener('click', () => this.onTrip(String(it.TripId)));
      tr.addEventListener('keydown', e => { if (e.key === 'Enter') this.onTrip(String(it.TripId)); });
      return tr;
    });
    this.tbody.replaceChildren(...rows);
    this.fit();
  }

  /** Big tiles at the top: the next train per line + direction (an arrival where that direction ends here). */
  renderNext(now) {
    const shown = new Set();
    let items = (this.data?.NextByDirection || []).filter(it => minsUntil(it.Time, now) >= -1);
    // wall screen at a hub (more panels than fit): the soonest departures only
    if (this.compact && items.length > KIOSK_MAX_TILES) {
      items = items.filter(it => it.Kind !== 'arrival').sort((a, b) => minsUntil(a.Time, now) - minsUntil(b.Time, now)).slice(0, KIOSK_MAX_TILES);
    }
    const tiles = items.map(it => {
      const arrival = it.Kind === 'arrival';
      if (!arrival) shown.add(String(it.TripId));
      const mins = minsUntil(it.Time, now);
      const sched = schedOf(it);
      const { late, html: pillTag } = pillHtml(it);
      const count = mins <= 0 ? (arrival ? 'Arriving' : 'Now') : mins === 1 ? 'Due' : `${mins}<small> min</small>`;
      const where = arrival
        ? `From ${esc(shortName(it.Origin || ''))}`
        : `To ${esc(shortName(it.FinalDestination || it.Destination || ''))}`;
      const via = arrival ? (it.Via ? `via ${esc(shortName(it.Via))}` : '')
        : (it.FinalDestination ? `via ${esc(shortName(it.Destination || ''))}` : '');
      const kind = arrival ? 'Arriving' : 'Departing';
      const lineName = it.LineName;   // the line the train is on at this station
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `next-tile ${arrival ? 'arr' : 'dep'}${mins <= 1 ? ' due' : ''}`;
      b.style.setProperty('--c', this.lineColor(lineName));
      b.style.setProperty('--ct', this.lineText(lineName));
      b.setAttribute('aria-label', `${kind}${it.Direction ? ', ' + it.Direction.toLowerCase() : ''}: ${arrival ? 'from' : 'to'} ${shortName(arrival ? it.Origin || '' : it.FinalDestination || it.Destination || '')}, ${mins <= 0 ? 'now' : mins + ' minutes'}, ${fmtTime(hmToSec(it.Time))}${it.Platform ? ', platform ' + it.Platform : ''}`);
      b.innerHTML = `
        <span class="nt-band">${esc(lineKey(lineName || ''))} line</span>
        <span class="nt-body">
          <span class="nt-kind">${kind}${it.Direction ? ' ' + esc(it.Direction.toLowerCase()) : ''}</span>
          <span class="nt-count${mins <= 1 ? ' word' : ''}">${count}</span>
          <span class="nt-where">${where}</span>
          ${via ? `<span class="nt-via">${via}</span>` : ''}
          <span class="nt-time"><span>${fmtTimeHtml(hmToSec(it.Time))}</span>${late && sched && sched !== it.Time ? ` <s>${fmtTime(hmToSec(sched))}</s>` : ''}${it.Platform ? `<span class="plat-box" title="Platform ${esc(it.Platform)}">${esc(it.Platform)}</span>` : ''}</span>
          <span class="nt-status">${pillTag}</span>
        </span>`;
      b.addEventListener('click', () => this.onTrip(String(it.TripId)));
      return b;
    });
    this.next.replaceChildren(...tiles);
    this.next.hidden = !tiles.length;
    this.table.querySelector('caption').textContent = tiles.length ? 'Later departures' : 'Next departures';
    return shown;
  }

  /** Wall screen (fixed height): show only the rows that fit whole, never half a row. Re-run when shown again. */
  fit() {
    if (!this.compact || this.root.hidden) return;
    const rows = [...this.tbody.rows];
    rows.forEach(tr => { tr.hidden = false; });
    const limit = this.root.getBoundingClientRect().bottom - 6;
    let over = false;
    for (const tr of rows) { over = over || tr.getBoundingClientRect().bottom > limit; tr.hidden = over; }
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
