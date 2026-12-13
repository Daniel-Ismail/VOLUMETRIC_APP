# Mining Sentry

## What it is

Mining Sentry is a Windows desktop program that shows a conveyor belt as the three
time-of-flight distance sensors of the test board see it. It reads the board's serial
console and draws the load in 3D and from above, works out the key figures, the belt speed,
the flow and the volume carried, keeps a volume history in a local database, and writes CSV
exports and recordings. It uses the same protocol and figures as the belt viewer in
`Pyhton Script 3D view/`. The program is built with Tauri 2: a Rust core and shell with a
React and TypeScript interface.

## What it needs

- Windows 10 or 11, 64-bit.
- The Microsoft Edge WebView2 Runtime, which current Windows 10 and 11 already carry. The
  folder build brings its own copy of the engine in `WebView2\`, so it does not depend on the
  one installed. If the exe-only build's window does not appear, the runtime is missing:
  install the Microsoft Edge WebView2 Runtime or bring Windows up to date with Windows Update,
  then start the program again.
- For live data: the test board on a USB serial port. The link runs at 921600 baud, 8 data
  bits, no parity, one stop bit. The board sends one `Sensor <n> results:` block per sensor
  and frame (4 or 8 rows of distances in mm) and, when it measures the belt speed, a line
  such as `BELT SPEED: 412.0 mm/s +/- 18.5`.

Nothing else is installed, and the program makes no network requests.

## Getting it and starting it

The Windows build runs on GitHub Actions for every push to the `desktop-app` branch
(workflow `.github/workflows/windows.yml`). Open the run on the repository's Actions page,
scroll to Artifacts and download one of the two:

| Artifact | What it holds |
| --- | --- |
| `MiningSentry-exe` | `MiningSentry.exe` alone; uses the WebView2 runtime installed in Windows (if the window does not appear, see What it needs). |
| `MiningSentry-folder` | The program folder: the exe, the engine in `WebView2\`, a `data\` folder holding only a short note, and a `README.txt`. |

Artifacts are kept for 14 days. GitHub delivers each one as a zip: unzip it into a folder of
your choice (the folder build's files land directly in it: `MiningSentry.exe`, `WebView2\`,
`data\` and `README.txt`), then double-click `MiningSentry.exe`. Keep the files of the folder
build together; the folder can live anywhere, a USB stick included.

Run one copy of the program at a time: a second copy cannot open the serial port the first
one holds (it shows `<port> · SerialException`) and writes to the same log.

The program is not signed. The first time, Windows may show "Windows protected your PC"
(SmartScreen): click "More info", then "Run anyway".

On the first start the program creates `data\` beside the exe. If that folder cannot be
written (a read-only drive, a protected folder), it uses `%LOCALAPPDATA%\MiningSentry`
instead, and the footer says so.

If the folder build could not include the engine, it carries `WebView2-Setup.exe` instead of
`WebView2\`: if the window does not appear, run that installer once, then start the program
again. The folder's `README.txt` says the same.

### Command-line options

All are optional; `MiningSentry.exe --help` lists them.

| Option | Meaning |
| --- | --- |
| `--port COM7` | serial port to open (default: picked automatically) |
| `--baud N` | baud rate (default 921600) |
| `--demo` | start with the simulated belt, no hardware |
| `--height MM` | sensor to belt distance in mm, 50 to 10000 (default: the saved value, else 800) |
| `--width MM` | spacing between adjacent sensors in mm, 0 to 10000 (default: the saved value, else 300) |
| `--sensors N` | number of sensors (default 3) |
| `--mesh N` | mesh samples per zone, clipped to 1 to 8 (default 4) |
| `--speed TEXT` | belt speed such as `"120 m/min"` or `"400 ft/min"` (MANUAL), or `board` or `sensors` |
| `--replay FILE` | play back the frames file of a recording (`data\recordings\recording_YYYYmmdd_HHMMSS_frames.csv`) instead of a port |

Without `--port`, the program opens the first port whose description names a USB serial
bridge (USB, UART, SERIAL, CH340, CP210, FTDI, ST-LINK), else the first port. A port that
fails is shown as `<port> · <error>` and retried every second.

## Using it

The window is made of panels that can be moved, docked and closed:

- **3D VIEW**: the belt, the sensors and the height surface; the camera orbits with the mouse.
- **TOP VIEW**: the height map from above with the sensor footprints, blocked zones and the load centre.
- **CROSS-BELT PROFILE**: the highest point of every column across the belt.
- **KEY FIGURES**: the figures of the belt picture, the volume each sensor sees and each sensor's health.
- **RAW DATA**: the last console lines and each sensor's newest or averaged distances.
- **TARE**: the test that measures the empty belt, and the tare in force per zone.
- **BELT**: belt speed and its source, material density, the total, and the sideways tracking of the load.
- **OUTLIER FILTER**: the spike filter, how removed zones are filled, and the outlier counter.
- **CONNECTION**: serial port, DEMO, replay, the link state and recording.
- **SETTINGS**: belt geometry, units and theme, where the data is kept and for how long, and the default layout.
- **BELT DASHBOARD**: volume per minute, hour or day, the key figures, recent trends and the tracking gauge.
- **SPIKE MONITOR**: where and how often the filter finds spikes, and how far they stick out.
- **EXPORT**: the figures of a period and its CSV files.

To try the program without the board, press DEMO in the CONNECTION panel (or start it with
`--demo`): it shows a simulated belt. For the board, connect it by USB, pick its COM port in
the CONNECTION panel with the arrows (SCAN looks again) and press CONNECT. The link line then
reads `<port> · 921600`. The volume is counted only while a belt speed is in force: typed in
the BELT panel (MANUAL), sent by the board (BOARD) or measured from the load (SENSORS).

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Pause / resume |
| R | Reset the 3D view |
| M | Spike monitor |
| D | Belt dashboard |
| E | Export |
| ? | The list of shortcuts |
| Esc | Close the list |

Keys typed into a field belong to the field.

### Recordings and replay

RECORD in the CONNECTION or EXPORT panel writes what arrives into two CSV files in
`data\recordings\`, named after the start time:

- `recording_YYYYmmdd_HHMMSS_frames.csv`: every frame as it arrived (time, seconds since the
  start, sensor, resolution and up to 64 distances).
- `recording_YYYYmmdd_HHMMSS_kpi.csv`: one row of key figures per second.

OPEN RECORDING in the CONNECTION panel (or `--replay FILE`) plays a `*_frames.csv` file back
at its own pace, as if the board were sending it; the link line reads `REPLAY · <name>`.

## Where things are kept

The data folder is `data\` beside `MiningSentry.exe` when it can be written, else
`%LOCALAPPDATA%\MiningSentry`, else `%TEMP%\MiningSentry`. It holds:

| File or folder | What it is |
| --- | --- |
| `mining_sentry.db` | The volume history (SQLite, WAL mode). Per-second rows are kept for 30 days by default (1 to 365, set in SETTINGS); per-minute rows and the list of recordings are kept until deleted. Old rows are trimmed at start and at midnight. Only a serial port's data is stored: DEMO and replay write nothing. |
| `settings.json` | The settings, saved whenever one changes. |
| `mining_sentry.log` | The program log. Above 5 MB it is moved to `mining_sentry.log.1` and a new one is started. |
| `recordings\` | The recordings. |
| `webview\` | The window engine's own cache. |

To move the program and its history to another PC, copy the exe together with its `data\`
folder.

### The settings file

`settings.json` is the belt viewer's settings file plus two keys. A value that is missing or
fails its check keeps the default, except that a count out of range (`avg_samples`,
`fill_around`) is clipped to its range; keys the program does not know are ignored.

| Key | Values (default) |
| --- | --- |
| `units` | `mm`, `cm`, `m`, `in`, `ft` (`mm`) |
| `palette` | `THERMAL`, `CLASSIC` (`THERMAL`) |
| `range` | `[low, high]` colour range in mm; `high` null is the belt height (`[0, null]`) |
| `range_auto` | colour range follows the load (`false`) |
| `tare_on` | heights from the tare instead of the flat belt (`true`) |
| `raw_view` | `raw`, `avg` (`raw`) |
| `avg_samples` | frames averaged in the AVG view, 1 to 1000 (20) |
| `fill_mode` | `hold`, `avg`, `zero` (`hold`) |
| `fill_around` | fill square, zones each side, 1 to 7 (1) |
| `tare_duration` | `[length, "s" or "f"]`, seconds or frames (`[5, "s"]`) |
| `belt_height` | sensor to belt in mm, 50 to 10000 (800) |
| `spacing` | sensor spacing in mm, 0 to 10000 (300) |
| `speed` | typed belt speed in mm/s, 0 to 50000; 0 is not set (0) |
| `speed_mode` | `manual`, `board`, `sensors` (`manual`) |
| `time_base` | `min`, `h` (`h`) |
| `density` | material density in kg/m³, up to 30000, or null for no mass figures (null) |
| `track_max` | load centre offset before BELT WANDER, mm (50) |
| `track_wobble` | load centre swing before WOBBLE, mm (30) |
| `track_ref` | load centre that counts as on track, mm (0) |
| `tare` | the tare per sensor, written by the TARE panel |
| `theme` | `dark`, `light`, `system` (`dark`) |
| `retention_days` | days the per-second rows are kept, 1 to 365 (30) |

### Exports

CSV files and pictures go to `exports\` beside the exe, or to `exports\` inside the data
folder when the exe's folder cannot be written. Files are named after the time they were
saved:

- EXPORT panel, CSV: five files `mining_sentry_<period>_YYYYmmdd_HHMMSS_<sheet>.csv`, one per
  sheet (Summary, Minutes, Hours, Days, Settings); the period is `since_reset`, `last_hour`,
  `today`, `last_24h` or `all`.
- BELT DASHBOARD, SAVE CSV: `volume_log_YYYYmmdd_HHMMSS.csv`.
- SPIKE MONITOR, SAVE CSV: `spike_stats_YYYYmmdd_HHMMSS.csv`.
- SNAPSHOT in the toolbar: `tof_snapshot_YYYYmmdd_HHMMSS.png`, a picture of the 3D view.

The tables are plain CSV: comma separated, UTF-8 without a byte order mark, CRLF line ends.

## Building from source

Needs Node 22 and Rust stable, as the workflow's `build` job uses them.

```
cd "Mining Sentry App"
npm ci
npm run tauri build -- --no-bundle
```

This writes `src-tauri/target/release/MiningSentry.exe` (on Linux `MiningSentry`, used only
for testing). `npm run tauri dev` starts the program with the interface reloading on change;
`npm run dev` runs the interface alone in a browser on simulated data.

The folder build is assembled on Windows the way the workflow's `handover` job does it: put
the exe in `handover\MiningSentry\`, then run `handover\assemble.ps1` in PowerShell. The
script fetches Microsoft's WebView2 Fixed Version Runtime into `WebView2\` (or, if that cannot
be fetched, the standalone installer as `WebView2-Setup.exe`), checks its signature and adds
`data\README.txt` and `README.txt`.

## Checking it

From `Mining Sentry App`:

```
npm test -- --run
npx tsc --noEmit -p .
npm run build
```

From `Mining Sentry App/src-tauri` (the program and its core crate):

```
cargo test
cargo clippy --all-targets -- -D warnings
```

The screenshot check is a one-off and not part of the tests. Install its browser with
`npm install --no-save playwright` and `npx playwright install chromium`, run `npm run build`,
serve the page with `npx vite preview` in one terminal and run
`node e2e/screenshots.mjs http://localhost:4173 screenshots` in another. It writes PNG pictures
of the default layout, of every panel and of the no-speed warning, in the dark and the light
theme and at the smallest window size, into the folder named last (here `screenshots\`); it
fails when the page reaches outside its own address or logs an error.

The workflow runs the interface tests, `cargo test` and clippy on Windows before every build.

## Not in this version

Excel workbooks, PDF reports, an installer, automatic updates, any networking, code
signing, and macOS or Linux builds.
