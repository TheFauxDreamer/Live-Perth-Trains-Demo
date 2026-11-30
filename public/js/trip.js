// Train details: every stop of one train (both halves of a through train) with estimated times.
import { shortName, lineKey } from './schematic.js';
import { perthSeconds, fmtTime, fmtTimeHtml, isStale } from './positions.js';

export class TripView {
  /**
   * @param root  the #trip section
   * @param deps  { stations, lineById, liveFor(trip), onBack(), backLabel() }
   */
  constructor(root, deps) {
    this.root = root; this.d = deps; this.chain = null; this.html = ''; this.scrolled = false;
  }

  show(chain) { this.chain = chain; this.html = ''; this.scrolled = false; this.root.hidden = false; this.render(); }
  hide() { this.chain = null; this.root.hidden = true; this.root.replaceChildren(); this.html = ''; }
  get open() { return !!this.chain; }

  /** Stops of the whole train: the second half of a through train is added from the joining stop on. */
  stops() {
    const out = [];
    this.chain.forEach((t, n) => {
      const live = this.d.liveFor(t);
      const delay = live ? live.delay : 0;
      const line = this.d.lineById.get(t.r);
      const from = n === 0 ? 0 : (t.pa ?? 1);
      for (let i = from; i < t.st.length; i++) {
        const [si, arr, dep = arr] = t.st[i];
        if (n > 0 && i === from) { // the joining stop: arrive as the first half, leave as the second
          const prev = out[out.length - 1];
          Object.assign(prev, { dep, delay: Math.max(prev.delay, delay), join: line });
          continue;
        }
        out.push({ si, arr, dep, delay, line, last: false });
      }
    });
    if (out.length) out[out.length - 1].last = true;
    return out;
  }

  render() {
    if (!this.chain) return;
    const { stations } = this.d;
    const first = this.chain[0], fin = this.chain[this.chain.length - 1];
    const line0 = this.d.lineById.get(first.r), finLine = this.d.lineById.get(fin.r);
    const live = this.d.liveFor(first) || this.d.liveFor(fin);
    const stops = this.stops();
    const now = perthSeconds();

    // where is the train now? first stop it hasn't left yet (by its own delayed clock)
    let cur = stops.findIndex(s => now - s.delay < s.dep);
    const done = cur === -1 || (stops.at(-1).last && now - stops.at(-1).delay > stops.at(-1).arr + 45);
    if (cur === -1) cur = stops.length;

    const delay = live?.delay || 0;
    const pill = live?.cancelled ? '<span class="pill cancel">Cancelled</span>'
      : !live ? '<span class="pill sched">Timetable</span>'
      : delay >= 60 ? `<span class="pill late${isStale(live) ? ' stale' : ''}">${Math.round(delay / 60)} min late</span>` : `<span class="pill ontime${isStale(live) ? ' stale' : ''}">On time</span>`;
    const asOf = live && isStale(live) ? `<span class="asof">as of ${fmtTime(perthSeconds(live.at))}</span>` : '';
    const lines = this.chain.map(t => lineKey(this.d.lineById.get(t.r)?.name || '')).join(' → ');

    const rows = stops.map((s, i) => {
      const est = (s.last ? s.arr : s.dep) + s.delay, sched = s.last ? s.arr : s.dep;
      const state = i < cur ? 'past' : i === cur ? (now - s.delay >= s.arr ? 'here' : 'next') : 'future';
      const tag = state === 'here' ? 'At platform' : state === 'next' && !done ? (i === 0 ? 'Departs' : 'Next') : s.last && i >= cur ? 'Arrives' : '';
      const join = s.join ? `<li class="join" style="--c:${s.join.color}"><span></span><span class="rail"></span><span class="n">Continues as ${esc(lineKey(s.join.name))} line</span></li>` : '';
      return `<li class="${state}${s.last ? ' end' : ''}" style="--c:${s.line.color}">
          <span class="t">${fmtTimeHtml(est)}${s.delay >= 60 ? `<s>${fmtTime(sched)}</s>` : ''}</span>
          <span class="rail"><i></i></span>
          <span class="n">${esc(shortName(stations[s.si].name))}</span>
          ${tag ? `<span class="stag">${tag}</span>` : ''}
        </li>${join}`;
    }).join('');

    const html = `
      <div class="board-head">
        <button type="button" class="back">‹ ${esc(this.d.backLabel())}</button>
        <span class="updated">${live ? 'Live data ' + fmtTime(perthSeconds(live.at)) : 'Timetable'}</span>
      </div>
      <h2><span class="bullet" style="--c:${line0.color}"></span>To ${esc(shortName(fin.h))}</h2>
      <p class="sub">${esc(lines)}${live?.ncar ? ' · ' + live.ncar + ' cars' : ''} ${pill}${asOf}</p>
      ${done ? '<p class="sub">This train has finished its trip.</p>' : ''}
      <ol class="stops" aria-label="Stops and estimated times">${rows}</ol>`;
    if (html === this.html) return;
    this.html = html;
    const list0 = this.root.querySelector('.stops'), keep = list0 ? list0.scrollTop : 0;
    this.root.innerHTML = html;
    this.root.querySelector('.back').onclick = () => this.d.onBack();
    const list = this.root.querySelector('.stops');
    if (!this.scrolled) { // first time: bring the train's next stop into view (inside the list only)
      const target = list.querySelector('.here, .next') || list.lastElementChild;
      if (target) list.scrollTop = Math.max(0, target.offsetTop - list.offsetTop - 60);
      this.scrolled = true;
    } else list.scrollTop = keep;
  }
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
