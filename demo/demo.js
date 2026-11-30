// Entry point of the static demo. The demo build loads this before js/app.js; the normal server never serves it.
import { installBackend, settings } from './backend.js';
import { mountControls } from './controls.js';

window.PTL_DEMO = { statusText: () => settings.delays ? 'Demo · simulated delays' : 'Demo · timetable only' };
installBackend();
mountControls();
