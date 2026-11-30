// Demo time controls: pause/play, speed, pick a time, +1 h, back to now, simulated delays on/off.
import { clock } from '../js/clock.js';
import { settings } from './backend.js';

const PERTH = 8 * 3600e3;
const SPEEDS = [1, 10, 60];
const pad = n => String(n).padStart(2, '0');

export function mountControls() {
  const wrap = document.querySelector('.map-wrap');
  if (!wrap) return;
  let speed = 1;   // chosen speed, kept while paused
  const bar = document.createElement('div');
  bar.className = 'demo-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Demo time controls');
  bar.innerHTML = `
    <span class="demo-tag">Demo</span>
    <button type="button" class="demo-play" aria-label="Pause">❚❚</button>
    <span class="demo-speeds">${SPEEDS.map(s => `<button type="button" data-speed="${s}" aria-pressed="${s === 1}">${s}×</button>`).join('')}</span>
    <label class="demo-time"><span class="sr">Time of day</span><input type="time" step="60"></label>
    <button type="button" class="demo-plus" title="Jump ahead one hour">+1 h</button>
    <button type="button" class="demo-now" title="Back to the real time, normal speed">Now</button>
    <label class="demo-delays"><input type="checkbox" checked><span>Delays</span></label>`;
  wrap.appendChild(bar);
  // clicks on the bar must not reach the map (which would close popovers or start a drag)
  for (const ev of ['pointerdown', 'click', 'wheel']) bar.addEventListener(ev, e => e.stopPropagation());

  const play = bar.querySelector('.demo-play'), time = bar.querySelector('.demo-time input');
  const speedBtns = [...bar.querySelectorAll('[data-speed]')];
  const sync = () => {
    const paused = clock.speed === 0;
    play.textContent = paused ? '▶' : '❚❚';
    play.setAttribute('aria-label', paused ? 'Play' : 'Pause');
    for (const b of speedBtns) b.setAttribute('aria-pressed', String(+b.dataset.speed === speed));
    if (document.activeElement !== time) {
      const d = new Date(clock.now() + PERTH);
      time.value = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    }
  };
  play.addEventListener('click', () => { clock.set(clock.now(), clock.speed === 0 ? speed : 0); sync(); });
  for (const b of speedBtns) b.addEventListener('click', () => {
    speed = +b.dataset.speed; clock.set(clock.now(), speed); sync();
  });
  time.addEventListener('change', () => {
    const m = /^(\d{1,2}):(\d{2})/.exec(time.value);
    if (!m) return;
    const now = clock.now();
    const midnight = Math.floor((now + PERTH) / 86400e3) * 86400e3 - PERTH;   // start of the current Perth day
    clock.set(midnight + (+m[1] * 3600 + +m[2] * 60) * 1000);
    time.blur(); sync();
  });
  bar.querySelector('.demo-plus').addEventListener('click', () => { clock.set(clock.now() + 3600e3); sync(); });
  bar.querySelector('.demo-now').addEventListener('click', () => { speed = 1; clock.set(Date.now(), 1); sync(); });
  bar.querySelector('.demo-delays input').addEventListener('change', e => {
    settings.delays = e.target.checked;
    clock.set(clock.now());   // makes the page fetch the (now different) delays and boards again
  });
  setInterval(sync, 1000);
  sync();
}
