// SVG schematic map: lines, stations, labels, train markers, pan/zoom.
import { U, shortName, NOTES, subPath } from './schematic.js';
import { drawGeography } from './geography.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};

export class MetroMap {
  constructor(svg, schem, { onStation, onTrain }) {
    this.svg = svg; this.s = schem; this.onStation = onStation; this.onTrain = onTrain;
    this.g = { geo: svg.querySelector('#geo'), lines: svg.querySelector('#lines'), route: svg.querySelector('#route'), stations: svg.querySelector('#stations'),
      labels: svg.querySelector('#labels') };
    this.trainLayer = document.getElementById('train-layer');   // HTML layer over the map (see updateTrains)
    this.trainWorld = document.getElementById('train-world');   // inside it: positioned in map units, follows pan/zoom
    addEventListener('resize', () => this.apply());
    this.trainEls = new Map();
    this.hiddenLines = new Set();
    this.markerScale = 1;            // bigger train markers on a wall screen (kiosk)
    this.view = { ...schem.bounds };
    this.draw();
    this.bindPanZoom();
    this.fit();
  }

  /** Swap to another layout (schematic <-> geographic). Train markers stay; the caller re-places them. */
  setSchematic(schem) {
    this.s = schem;
    for (const g of Object.values(this.g)) g?.replaceChildren();
    this.draw();
    for (const name of this.hiddenLines) this.setLineVisible(name, false);
    this._declutterK = 0;
    // markers jump to their spot on the new map rather than gliding over from old-layout coordinates
    for (const m of this.trainEls.values()) { m._anim?.cancel(); m._mv = null; }
    this._lastCommit = 0;
    this.fit();
  }

  draw() {
    const { lines, symbols, complexes } = this.s;
    const LINE_W = this.s.lineW;
    this.svg.dataset.layout = this.s.layout;
    if (this.s.layout === 'geo' && this.g.geo) drawGeography(this.g.geo);
    // lines: a thin halo under each so parallel bands read as separate tracks
    for (const l of lines) {
      el('path', { d: l.d, class: 'line-halo', 'stroke-width': LINE_W + 3 }, this.g.lines);
    }
    for (const l of lines) {
      l.el = el('path', { d: l.d, class: 'line-path', stroke: l.color, 'stroke-width': LINE_W, 'data-line': l.name }, this.g.lines);
    }
    // interchange connectors (e.g. Perth <-> Perth Underground)
    for (const c of complexes) {
      for (let i = 0; i + 1 < c.length; i++) {
        const a = c[i], b = c[i + 1];
        el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'xfer-out' }, this.g.stations);
        el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'xfer-in' }, this.g.stations);
      }
    }
    // stations
    this.stationEls = new Map();
    for (const s of symbols) {
      const g = el('g', { class: 'station' + (s.lines > 1 ? ' interchange' : '') + (s.terminus ? ' terminus' : ''),
        tabindex: 0, role: 'button', 'aria-label': shortName(s.name) + ' station' }, this.g.stations);
      const long = Math.hypot(s.a[0] - s.b[0], s.a[1] - s.b[1]) > 1;
      if (long) { // capsule across parallel bands
        el('line', { x1: s.a[0], y1: s.a[1], x2: s.b[0], y2: s.b[1], class: 'cap-out' }, g);
        el('line', { x1: s.a[0], y1: s.a[1], x2: s.b[0], y2: s.b[1], class: 'cap-in' }, g);
      } else {
        el('circle', { cx: s.a[0], cy: s.a[1], r: s.lines > 1 || s.terminus ? 6.5 : 5 }, g);
      }
      el('circle', { cx: s.x, cy: s.y, r: 16, class: 'hit' }, g); // generous tap target
      g.addEventListener('click', e => { e.stopPropagation(); this.onStation(s.name); });
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.onStation(s.name); } });
      this.stationEls.set(s.name, g);
      this.label(s);
    }
    // notes (e.g. through-running at Elizabeth Quay), under the station's label
    for (const n of NOTES) {
      const s = symbols.find(x => shortName(x.name) === n.station);
      if (!s) continue;
      const t = el('text', { x: Math.max(s.a[0], s.b[0]) + 12, y: (s.a[1] + s.b[1]) / 2 + 20, class: 'label note' }, this.g.labels);
      t.textContent = n.text;
    }
  }

  label(s) {
    const name = shortName(s.name);
    const cls = 'label' + (s.terminus ? ' terminus' : '') + (s.junction ? ' xchg' : '') + (name === 'Perth' ? ' hub' : '')
      + (this.s.layout === 'geo' && Math.hypot(s.x, s.y) < 100 ? ' inner' : '');   // central stations (geographic map)
    // label direction -> [unit vector, text-anchor, rotation, baseline nudge]
    const k = Math.SQRT1_2;
    const DIRS = {
      r: [[1, 0], 'start', 0, 4], l: [[-1, 0], 'end', 0, 4], t: [[0, -1], 'middle', 0, -2], b: [[0, 1], 'middle', 0, 11],
      tr: [[0, -1], 'start', 0, -2],
      ur: [[k, -k], 'start', -45, 0], dl: [[-k, k], 'end', -45, 0], ul: [[-k, -k], 'end', 45, 0], dr: [[k, k], 'start', 45, 0],
    };
    const [[ux, uy], anchor, rot, nudge] = DIRS[s.label] || DIRS.r;
    // start from whichever end of the station symbol (capsule) points in the label direction
    const ea = s.a[0] * ux + s.a[1] * uy, eb = s.b[0] * ux + s.b[1] * uy;
    const [px, py] = ea >= eb ? s.a : s.b;
    const gap = 12;
    let x = px + ux * gap, y = py + uy * gap + nudge;
    if (s.label === 'tr') x = px - 6;
    const t = el('text', { x, y, 'text-anchor': anchor, class: cls,
      transform: rot ? `rotate(${rot} ${x} ${y})` : '' }, this.g.labels);
    t.textContent = name;
    t.dataset.station = s.name;
    if (rot) t.setAttribute('dy', '0.35em');
  }

  // ---------- trains ----------
  // Smooth motion: trains move very slowly on screen (about 1 px a second), and browsers round the position of
  // anything moved from JavaScript to whole pixels (Firefox especially), so a train ticks along a pixel at a time
  // and steps on diagonals. Movement the browser animates ITSELF is drawn on the GPU at sub-pixel precision.
  // So: every MOVE_STEP_MS each marker gets a linear Web Animation from where it is now to where it will be one step
  // later (s.fx, s.fy). Markers live in #train-world, a container transformed exactly like the SVG's viewBox, so
  // their positions are in map units and pan/zoom only changes the container (instant, animations untouched).
  // Called every frame: positions are committed once per step; classes, colour and heading whenever they change.
  updateTrains(states) { // Map trainKey -> {x,y,fx,fy,angle,status,line,color,aria,...} in map units
    this.lastStates = states;
    const world = this.trainWorld;
    if (!world) return;
    const now = performance.now();
    const step = this.moveStepMs || 1000;
    const commitAll = !this.reduceMotion && now - (this._lastCommit || 0) >= step;
    if (commitAll) this._lastCommit = now;

    for (const [id, m] of this.trainEls) if (!states.has(id)) { m._anim?.cancel(); m.remove(); this.trainEls.delete(id); }
    for (const [id, s] of states) {
      let m = this.trainEls.get(id);
      const isNew = !m;
      if (!m) {
        m = document.createElement('div');
        m.className = 'train'; m.tabIndex = 0; m.setAttribute('role', 'button');
        const svg = el('svg', { viewBox: '-12 -12 24 24', 'aria-hidden': 'true' }, m);
        el('circle', { r: 9.5, class: 'ring' }, svg);
        m._body = el('circle', { r: 7, class: 'body' }, svg);
        m._chev = el('path', { d: 'M-2.6 -3.4 L3.2 0 L-2.6 3.4 Z', class: 'chev' }, svg);
        m.addEventListener('click', e => { e.stopPropagation(); this.onTrain(id); });
        m.addEventListener('keydown', e => { if (e.key === 'Enter') this.onTrain(id); });
        world.appendChild(m);
        this.trainEls.set(id, m);
      }
      const T = (x, y) => `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      if (this.reduceMotion) {
        m.style.transform = T(s.x, s.y);
      } else if (commitAll || isNew) {
        // where the marker is right now (inside its current animation), and where it should be one step from now
        let fx = s.x, fy = s.y;
        if (m._mv) {
          const f = Math.min(Math.max((now - m._mv.t0) / step, 0), 1);
          fx = m._mv.x0 + (m._mv.x1 - m._mv.x0) * f; fy = m._mv.y0 + (m._mv.y1 - m._mv.y0) * f;
        }
        const tx = s.fx ?? s.x, ty = s.fy ?? s.y;
        if (Math.hypot(tx - fx, ty - fy) > U * 6) { fx = s.x; fy = s.y; }   // far off (big new delay, woke from sleep): jump
        const anim = m.animate([{ transform: T(fx, fy) }, { transform: T(tx, ty) }],
          { duration: step, easing: 'linear', fill: 'forwards' });
        m._anim?.cancel();
        m._anim = anim;
        m._mv = { x0: fx, y0: fy, x1: tx, y1: ty, t0: now };
      }
      const rot = `rotate(${s.angle.toFixed(1)})`;
      if (m._rot !== rot) { m._chev.setAttribute('transform', rot); m._rot = rot; }
      if (m._fill !== s.color) { m._body.setAttribute('fill', s.color); m._fill = s.color; } // through train changing line
      const cls = `train ${s.status}${s.stale ? ' stale' : ''}${s.id === this.selectedTrain ? ' selected' : ''}${this.hiddenLines.has(s.line) ? ' hidden' : ''}`;
      if (m.className !== cls) m.className = cls;
      if (m._aria !== s.aria) { m.setAttribute('aria-label', s.aria); m._aria = s.aria; }
    }
  }

  /** Highlight one train's route: pieces = [{ line, d0, d1 }] (distances along each line's path). Dims the rest. */
  highlightRoute(pieces) {
    this.g.route.replaceChildren();
    for (const { line, d0, d1 } of pieces) {
      const d = 'M' + subPath(line, d0, d1).map(p => p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join('L');
      el('path', { d, class: 'route-casing', 'stroke-width': this.s.lineW + 8 }, this.g.route);
      el('path', { d, class: 'route-path', stroke: line.color, 'stroke-width': this.s.lineW + 3 }, this.g.route);
    }
    this.svg.classList.toggle('has-route', pieces.length > 0);
  }
  clearRoute() { this.highlightRoute([]); }

  /** Centre the map on a point without changing the zoom. */
  panTo(x, y) { this.view = { ...this.view, x: x - this.view.w / 2, y: y - this.view.h / 2 }; this.apply(); }

  selectStation(name) {
    for (const [n, g] of this.stationEls) g.classList.toggle('selected', n === name);
    for (const t of this.g.labels.querySelectorAll('.label')) t.classList.toggle('selected', t.dataset.station === name);
    if (this.s.layout === 'geo') this.declutter();
  }

  setLineVisible(name, visible) {
    visible ? this.hiddenLines.delete(name) : this.hiddenLines.add(name);
    for (const l of this.s.lines) l.el.classList.toggle('dim', this.hiddenLines.has(l.name));
  }

  /** Screen position (relative to the svg) of a map point. */
  toScreen(x, y) {
    const r = this.svg.getBoundingClientRect();
    const k = Math.min(r.width / this.view.w, r.height / this.view.h);
    const ox = (r.width - this.view.w * k) / 2, oy = (r.height - this.view.h * k) / 2;
    return [ox + (x - this.view.x) * k, oy + (y - this.view.y) * k];
  }

  // ---------- pan / zoom (viewBox) ----------
  apply() {
    const v = this.view;
    this.svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
    { // screen px per map unit, for CSS that keeps things readable when zoomed far out (geographic map)
      const r = this.svg.getBoundingClientRect();
      const k = Math.min(r.width / v.w, r.height / v.h) || 1;
      this.svg.style.setProperty('--k', k.toFixed(4));
      const z = k < 0.3 ? 'far' : k < 0.75 ? 'mid' : 'near';
      if (this.svg.dataset.zoom !== z) this.svg.dataset.zoom = z;
      if (this.s.layout === 'geo' && Math.abs(Math.log(k / (this._declutterK || 1))) > 0.04) {
        this._declutterK = k;
        cancelAnimationFrame(this._declutterRaf);
        this._declutterRaf = requestAnimationFrame(() => this.declutter());
      }
    }
    // the train container gets the same map-units -> screen mapping as the SVG (viewBox, centred, "meet")
    if (this.trainWorld) {
      const r = this.svg.getBoundingClientRect();
      const k = Math.min(r.width / v.w, r.height / v.h) || 1;
      const ox = (r.width - v.w * k) / 2 - v.x * k, oy = (r.height - v.h * k) / 2 - v.y * k;
      this.trainWorld.style.transform = `translate(${ox}px, ${oy}px) scale(${k})`;
      // markers scale with the map like stations and lines, but never below 12 px on screen
      // geographic map: it spans a much wider zoom range, so keep markers between 16 and 26 px on screen
      // (scaled with the map in between); the schematic keeps its own rule
      const ts = this.s.layout === 'geo'
        ? Math.min(Math.max(22 * k, 16), 26) * this.markerScale / k
        : Math.max(22 * this.markerScale, 12 / k);
      this.trainWorld.style.setProperty('--ts', ts + 'px');
    }
    this.onView?.();
  }
  /** Geographic map: hide labels that would overlap a more important one (Perth, line ends, interchanges, other
   *  stations, then area and water names). Run when the zoom changes; panning doesn't change overlaps. */
  declutter() {
    if (this.s.layout !== 'geo') return;
    const items = [...this.svg.querySelectorAll('#labels .label, #geo .geo-name')];
    for (const t of items) t.classList.remove('clash');
    const rank = c => c.contains('hub') ? 0 : c.contains('selected') ? 0 : c.contains('terminus') ? 1 : c.contains('xchg') ? 2
      : c.contains('note') ? 5 : c.contains('geo-name') ? (c.contains('minor') ? 4.5 : 4) : 3;
    const boxes = items.map(t => ({ t, r: t.getBoundingClientRect(), k: rank(t.classList) }))
      .filter(b => b.r.width > 0).sort((a, b) => a.k - b.k);
    const placed = [], pad = 2;
    for (const b of boxes) {
      const { r } = b;
      if (placed.some(q => r.left < q.right + pad && r.right > q.left - pad && r.top < q.bottom + pad && r.bottom > q.top - pad)) b.t.classList.add('clash');
      else placed.push(r);
    }
  }
  fit() { this.view = { ...this.s.bounds }; this.apply(); }
  /** Frame a set of map points (e.g. a line's stations), with room for labels around them. */
  fitPoints(pts, pad = U * 1.2) {
    if (!pts.length) return this.fit();
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
    const r = this.svg.getBoundingClientRect(), aspect = r.width / (r.height || 1);
    let w = x1 - x0, h = y1 - y0;
    if (w / h < aspect) w = h * aspect; else h = w / aspect;
    this.view = { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };
    this.apply();
  }
  focus(x, y, scaleUnits = 9) {
    const r = this.svg.getBoundingClientRect(), aspect = r.width / (r.height || 1);
    const h = U * scaleUnits, w = h * aspect;
    const b = this.s.bounds;
    const clamp = (v, size, lo, span) => size >= span ? lo + (span - size) / 2 : Math.min(Math.max(v, lo), lo + span - size);
    this.view = { x: clamp(x - w / 2, w, b.x, b.w), y: clamp(y - h / 2, h, b.y, b.h), w, h }; this.apply();
  }
  zoom(factor, cx, cy) { // cx, cy in map units
    const v = this.view, b = this.s.bounds;
    let minW = U * 3;
    if (this.s.layout === 'geo') {
      // geographic map: stop zooming in at about 1.5 screen px per map unit, where stations, names and lines are
      // still their normal size (any closer and everything balloons)
      const r = this.svg.getBoundingClientRect(), KMAX = 1.5;
      minW = Math.max(minW, Math.min(r.width / KMAX, (r.height / KMAX) * (v.w / v.h)));
    }
    const nw = Math.min(Math.max(v.w * factor, minW), b.w * 2.5);
    const f = nw / v.w;
    cx ??= v.x + v.w / 2; cy ??= v.y + v.h / 2;
    this.view = { x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f, w: v.w * f, h: v.h * f };
    this.apply();
  }
  clientToMap(clientX, clientY) {
    const pt = this.svg.createSVGPoint(); pt.x = clientX; pt.y = clientY;
    const m = this.svg.getScreenCTM().inverse();
    const p = pt.matrixTransform(m);
    return [p.x, p.y];
  }
  bindPanZoom() {
    const svg = this.svg, ptrs = new Map();
    let last = null, pinch = null, moved = false;
    svg.addEventListener('wheel', e => {
      e.preventDefault();
      const [x, y] = this.clientToMap(e.clientX, e.clientY);
      this.zoom(Math.exp(e.deltaY * 0.0015), x, y);
    }, { passive: false });
    svg.addEventListener('pointerdown', e => {
      ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = false;
      if (ptrs.size === 1) last = [e.clientX, e.clientY];
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) };
      }
    });
    svg.addEventListener('pointermove', e => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 2 && pinch) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const [x, y] = this.clientToMap((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        this.zoom(pinch.d / d, x, y); pinch.d = d; moved = true;
      } else if (ptrs.size === 1 && last) {
        const dx = e.clientX - last[0], dy = e.clientY - last[1];
        if (!moved && Math.hypot(dx, dy) < 4) return;
        if (!moved) { svg.setPointerCapture(e.pointerId); svg.classList.add('dragging'); }
        moved = true;
        const m = svg.getScreenCTM();
        this.view.x -= dx / m.a; this.view.y -= dy / m.d;
        last = [e.clientX, e.clientY];
        this.apply();
      }
    });
    const end = e => {
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (ptrs.size === 1) last = [...ptrs.values()][0];
      if (!ptrs.size) { svg.classList.remove('dragging'); last = null; }
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
    // swallow the click that ends a drag so it doesn't select a station
    svg.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  }
}
