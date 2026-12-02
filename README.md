# Perth Trains Live

An unofficial live map of Perth's MetroNet trains, with station departure boards. Plain HTML, CSS and JavaScript in the browser and one zero-dependency Node server. No framework, no build step, no npm packages.

**Not affiliated with or endorsed by Transperth or the Public Transport Authority of WA.** Train positions are estimates worked out from the published timetable (and, if you turn it on, the last known delays).

<p>
  <img src="docs/screenshot-schematic.png" width="49%" alt="Schematic map with the departure board for Perth station">
  <img src="docs/screenshot-geographic.png" width="49%" alt="Geographic map with real station positions over simple geography">
</p>

## Features
- Map of every line in its own colour, with estimated train positions that move smoothly between stations (in some browsers)
- Two map styles: a **schematic** (45° metro-map) and a **geographic** map with real station positions over simple shapes for the ocean, rivers, lakes, parks, hills and place names. Each geography layer can be switched off
- Departure boards per station, with the next train per line and direction
- Tap a train for its stops and estimated times; its route is highlighted on the map
- Colour schemes (Classic, Subway, Green) and Auto / Light / Dark, remembered per device
- Phone layout, and a `?kiosk` wall-screen layout

## Demo
A static demo (no server) runs at https://perthtrains.fauxprojects.xyz with the timetable baked in. Delays there
are **simulated**, and a bar on the map lets you pause, run time at 10× or 60×, jump to a time of day or an hour
ahead, and go back to now. Once the baked timetable expires, the demo reuses the same weekday from its last week.
Build it yourself with `python demo/build_demo.py --data <folder with network.json and timetable.json> --out <site folder>`;
the `demo/` files only exist in that build, never in the normal app.

## Run it
- **Node 22+:** `node server.mjs`, then open http://localhost:8080 (`PORT` changes the port).
  The first start downloads the official GTFS timetable (~30 MB) and builds `data/` (needs `unzip` on Linux/macOS,
  or `tar` on Windows 10+).
- **Docker:** `docker compose up -d --build`, then open http://localhost:8080.

## URL options
| Option | What |
|---|---|
| `?station=Joondalup` | Open that station's board |
| `?map=geo` / `?map=schematic` | Map style |
| `?scheme=classic\|subway\|green`, `?mode=auto\|light\|dark` | Colours |
| `?fit=Joondalup,Perth` | Frame these stations on the map |
| `?kiosk` | Wall-screen layout: bigger text, returns to the start view 2 minutes after the last touch |

## Settings (environment variables)
| Name | Default | What |
|---|---|---|
| `PORT` | 8080 | Port to listen on |
| `UPSTREAM_MIN_INTERVAL_S` | 0 | 0 = timetable only. See *Live delays* below before changing it |
| `PRIORITY_STATIONS` | `Perth Stn` | Station(s) the live request goes to first (comma-separated GTFS names). Boards people have open are next |
| `DATA_DIR` | `./data` | Where the built timetable lives |
| `GTFS_URL` | operator's GTFS zip | Timetable source |

## Live delays (off by default)
Out of the box everything comes from the published timetable. The server can also read delays from the **undocumented** endpoint behind the operator's public *Live Train Times* page. It isn't an official API: it may change or stop working at any time, and it rate-limits per IP address (HTTP 429 has been seen after about 25 requests in under 2 minutes, with the block lasting more than 1 hour, which also breaks the operator's own page for everyone on that connection).

If you choose to turn it on, it's at your own risk: set `UPSTREAM_MIN_INTERVAL_S=900` (or more). The server then makes at most one request every 15 minutes for everything, builds every board itself from the timetable plus the last known delays, and backs off after a 429 (60 minutes, then the gap doubles, up to 4x). Browsers never cause a request. Please don't lower the interval. State is saved in `data/live-state.json`, so restarts can't cause extra requests.

## Layout
| Path | What |
|---|---|
| `server.mjs` | Static files, `/api/trips`, `/api/live`, `/api/station/<Name> Stn`, `/healthz`; caching, the live-request scheduler and backoff, trip-ID matching |
| `build/gtfs-to-json.mjs` | GTFS zip → `data/network.json` (lines, stations) + `data/timetable.json` (rail trips, calendar) |
| `public/index.html`, `public/css/app.css` | Page and styling |
| `public/js/schematic.js` | Schematic station positions and parallel-band geometry (**add a new station here**, one line), plus the geographic layout from the GTFS coordinates |
| `public/js/geography.js` | Simplified geography shapes for the geographic map. Approximate by design |
| `public/js/positions.js` | Timetable + delay → position between stations |
| `public/js/map.js` | SVG drawing, train markers, pan/zoom, label decluttering |
| `public/js/board.js` | Departure board |
| `public/js/trip.js` | Train details: stop list with estimated times |
| `public/js/app.js` | Wiring, polling, popovers, URL state, Display menu |

## AI disclosure
> [!NOTE]
> **This project was built with AI assistance.**
> Much of the code and documentation was written with Anthropic's Claude (via Claude Code), directed and tested by
> the maintainer.
>
> - Train positions and times come from ordinary code working from the timetable, **not from an AI model**.
> - The app makes **no AI calls** at runtime.

## Data and licence
Timetable data is available free of charge from [www.transperth.wa.gov.au](https://www.transperth.wa.gov.au) (GTFS, under the operator's data licence). The page shows this attribution; keep it if you deploy your own copy.
The data licence doesn't allow using the operator's trademarks with the data, so this project uses none of its logos or branding. The timetable isn't included in this repository: the server downloads and builds it on first start.

The code is released under the MIT licence (see `LICENSE`).
