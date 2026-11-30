// The time the app runs on. Normally it is simply the real time (now() === Date.now()).
// The static demo (demo/) can pause it, speed it up or jump to another time; nothing else ever changes it.
// Changes are announced with a 'ptl-clock' event on window, so boards and the map can catch up at once.
let realBase = Date.now(), simBase = realBase, speed = 1;

export const clock = {
  /** Current time in ms (real time unless the demo changed it). */
  now: () => simBase + (Date.now() - realBase) * speed,
  /** Simulated seconds per real second: 1 normally, 0 when paused. */
  get speed() { return speed; },
  /** Demo only: continue from simMs at the given speed. */
  set(simMs, newSpeed = speed) {
    simBase = simMs; realBase = Date.now(); speed = newSpeed;
    dispatchEvent(new CustomEvent('ptl-clock', { detail: { now: simMs, speed } }));
  },
};
