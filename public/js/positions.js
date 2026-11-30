// Estimated train positions: timetable + live delay, interpolated between stations.
import { clock } from './clock.js';

const PERTH_OFFSET = 8 * 3600; // UTC+8, no daylight saving
// A trip's last reported delay is used until the trip ends: delays rarely disappear, and live data
// is fetched at most every 15 min. A report older than STALE_MS (two missed fetches) is still used, but
// shown as old: faded ring and pill, 'as of' times.
export const STALE_MS = 30 * 60e3;
export const isStale = live => !!live && clock.now() - (typeof live.at === 'number' ? live.at : Date.parse(live.at)) > STALE_MS;

/** Seconds since Perth midnight (fractional). */
export const perthSeconds = (ms = clock.now()) => ((ms / 1000 + PERTH_OFFSET) % 86400 + 86400) % 86400;
export const perthDate = (ms = clock.now()) => new Date(ms + PERTH_OFFSET * 1000).toISOString().slice(0, 10).replace(/-/g, '');

// Times are shown in 12-hour form ("9:42 am"). The server keeps 24-hour data; only the display changes.
function parts12(sec) {
  sec = ((Math.round(sec / 60) * 60) % 86400 + 86400) % 86400;
  const h = Math.floor(sec / 3600), m = String(Math.floor(sec / 60) % 60).padStart(2, '0');
  return [`${h % 12 || 12}:${m}`, h < 12 ? 'am' : 'pm'];
}
/** "9:42 am" (plain text: labels, popovers, the clock). */
export function fmtTime(sec) { const [t, ap] = parts12(sec); return `${t} ${ap}`; }
/** "9:42" + a small "am" (HTML: the big time columns on boards and stop lists). */
export function fmtTimeHtml(sec) { const [t, ap] = parts12(sec); return `${t}<small class="ap">${ap}</small>`; }
/** "09:42" or "9:42" -> seconds since midnight. */
export const hmToSec = s => { const [h, m] = String(s).split(':').map(Number); return h * 3600 + m * 60; };

const ease = f => f * f * (3 - 2 * f); // accelerate out of / brake into stations

/**
 * @param trip  {id, r, d, h, st:[[stationIdx, arr, dep?]...]}
 * @param line  schematic line (S, cum, index)
 * @param now   Perth seconds
 * @param live  live entry for this trip or undefined
 * @param opts  through-running hand-over: { showFrom } hides the second half of a through train until it leaves
 *              the joining stop; { holdUntil } keeps the first half waiting at its last stop until then
 * @returns null when the train isn't on the map now
 */
export function trainState(trip, line, now, live, opts = {}) {
  if (live?.cancelled) return null;
  const known = !!live;
  const delay = live ? live.delay : 0;
  const t = now - delay;
  const st = trip.st;
  const first = st[0], last = st[st.length - 1];
  const dep0 = first[2] ?? first[1];
  if (opts.showFrom != null && t < opts.showFrom) return null;
  // a train lingers 45 s at its terminus; a through train's first half instead waits exactly until the second leaves
  if (t < dep0 - 90 || t > (opts.holdUntil ?? last[1] + 45)) return null;

  let from = 0, to = 0, f = 0, dwell = false;
  if (t <= dep0) { dwell = true; }
  else {
    for (let i = 0; i < st.length; i++) {
      const arr = st[i][1], dep = st[i][2] ?? arr;
      if (t >= arr && t <= dep) { from = to = i; dwell = true; break; }
      const next = st[i + 1];
      if (next && t > dep && t < next[1]) { from = i; to = i + 1; f = ease((t - dep) / (next[1] - dep)); break; }
      if (!next) { from = to = i; dwell = true; }
    }
  }
  const ka = line.index.get(st[from][0]), kb = line.index.get(st[to][0]);
  if (ka === undefined || kb === undefined) return null;
  const da = line.cum[ka], db = line.cum[kb];
  // direction of travel along the line's path: towards the next stop (or the one after when dwelling)
  const nextI = Math.min(dwell ? from + 1 : to, st.length - 1), prevI = Math.max(nextI - 1, 0);
  const kn = line.index.get(st[nextI][0]), kp = line.index.get(st[prevI][0]);
  const dir = kn !== undefined && kp !== undefined && kn !== kp ? Math.sign(line.cum[kn] - line.cum[kp]) : 1;
  const status = !known ? 'sched' : delay >= 120 ? 'late' : 'ontime';
  return {
    dist: da + (db - da) * f, dir, dwell, status, delay: known ? delay : null, stale: isStale(live),
    at: dwell ? st[from][0] : null, next: dwell ? (st[from + 1]?.[0] ?? null) : st[to][0],
    nextTime: dwell ? (st[from][2] ?? st[from][1]) + delay : st[to][1] + delay,
  };
}
