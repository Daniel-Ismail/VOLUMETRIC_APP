# Mining Sentry

## What it is

Mining Sentry is a Windows desktop program that shows a conveyor belt as the three
time-of-flight distance sensors of the test board see it. It reads the board's serial
console and draws the load in 3D and from above, works out the key figures, the belt speed,
the flow and the volume carried, keeps the history in a local database that can be looked
through row by row, and writes reports, workbooks, CSV files and recordings. It uses the same
protocol and figures as the reference viewer `tof_belt_viewer.py`, kept with the sensor
firmware. The program is built with Tauri 2: a Rust core and shell with a React and
TypeScript interface.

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
| `--port COM7` | serial port to open (default: picked automatically); `--port DEMO` is the same as `--demo` |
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

The window has a title bar, a sidebar with six pages and a status line. A card with two arrows
in its corner can be made to fill its page and put back again; nothing can be closed or lost.
History and Alerts also open in a window of their own (Open in a window), beside the main one.

| Page | What it shows |
| --- | --- |
| Live | Five figures: the volume on the belt, the flow, the belt speed, the height of the load (peak, mean and the share of the belt it covers) and the total; the belt in 3D, from above with the gauge of the belt tracking under it, and as a profile across; the state of each sensor with the volume it sees, and the last events. The button on the speed figure opens the speed settings. |
| Sensors | A card per sensor with the map of its zones and its figures, its raw distances, its tare and Set aside; how the sensors are joined where they overlap; the outlier filter, the tare test and the serial console. |
| Data | Every stored row as a table: seconds, minutes, hours, days, events, warnings and recordings. |
| History | The volume per minute, hour or day with its running sum, the key figures, the trends of the last ten minutes and the belt tracking. |
| Alerts | The warnings now in force, the past ones, and the spike monitor: where and how often the filter finds outliers. |
| Settings | Belt geometry, speed and density, tracking limits, the daily reset; theme, units, palette and site name; how long data is kept and where; the connection. |

Four sheets slide in from the right over any page: Connection (click the link in the title
bar), Export (the Export button or E), Adjust (the Adjust button of the 3D view or A), which holds
the colour, filter, belt and units controls, and Keyboard shortcuts (?). The tare of a sensor opens in
a sheet of its own from the Sensors page. The Sensors card of the Live page opens two more: Raw values,
the distances of every sensor side by side, and Tare, the tare of every sensor side by side, to look
at and to edit.

To try the program without the board, press Demo in the Connection sheet (or start it with
`--demo`): it shows a simulated belt. For the board, connect it by USB, choose its COM port in
the Connection sheet (Scan looks again) and press Connect. The link then reads
`<port> · 921600`. The small curves under the volume and the flow start empty after every
connect and fill as data arrives. The volume is counted only while a belt speed is in force:
typed (MANUAL), sent by the board (BOARD) or measured from the load (SENSORS).

The theme follows Windows unless Light or Dark is chosen in Settings. At the first start the
window fills the screen; after that it opens again where it was closed, as long as that place is still
on a connected screen, and is made smaller when it is larger than every screen.

### Coming from the viewer

The settings and the history of the reference viewer are taken over in Settings, on the Data card
under From the Python viewer. Both files lie beside `tof_belt_viewer.py` and are only read.

- **Import settings and tare…** takes `mining_sentry.json`: the settings, and the tare per
  resolution. A value that fails its check is left out and the one in force stays; a tare for
  another number of sensors is skipped. The message counts the settings taken and names each tare.
- **Import volume history…** takes `mining_sentry_volume.csv`: its minutes are added to the
  history. A minute that is stored already stays as it is. Lines that are malformed, given twice or
  dated in the future are skipped, and the message says how many of each. When the minutes cannot
  be stored, the message says so and nothing is added.

The counted total grows by the imported minutes that lie after its start. Importing the same file
again adds nothing.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Pause / resume |
| R | Reset the 3D view |
| 1 to 6 | The pages, in the sidebar's order |
| M | Alerts, with the spike monitor |
| D | History |
| E | Export |
| A | Adjust the view, filter, belt and units |
| ? | The list of shortcuts |
| Esc | Close a sheet, or put a maximised card back |

Keys typed into a field belong to the field. While a sheet is open, the keys of the pages rest.

### The total and the daily reset

The total counts the volume carried since it was last started again, and it survives a restart
of the program: at the next connect to a serial port it is taken up from the stored data.
Reset on the Live page (or Reset total on the History page) starts it again by hand.

With Daily total reset in Settings the total starts again by itself at the chosen time every
day. Switching it on, or changing the time, leaves the total alone: the first reset is at the
next time the clock shows it. A reset missed while the program was closed is made up for at
the next start.

### Where the sensors overlap

Neighbouring sensors see a common strip of the belt. There their heights are blended by
distance: the nearer a point lies to a sensor, the more that sensor counts, from full weight
where it alone sees the belt down to nothing at the edge of its view. The weights at each
point add up to one, so a load in the overlap is counted once and the surface has no step. The
Sensors page draws the weights and lists the volume each sensor and each pair would give alone.

### Setting a sensor aside

A sensor with a dirty window or a fault can be left out with Set aside on its card. It keeps
showing its own figures, but its heights no longer enter the surface, the volume or the flow,
its neighbours carry the overlap, and it raises no warnings. Use takes it back. This is not
stored: after a restart of the program every sensor is in use.

### The Data page

A tab for each kind of row and a range of time (today, yesterday, the last 24 hours, 7 or 30
days, all, or a custom one) choose what is shown. A click on a column's title sorts by it, the
button beside it filters it, and Columns chooses which columns are there. The bottom row holds
the totals of everything the filters let through, not only of the rows on the screen. Copy puts
the rows loaded so far on the clipboard, Export CSV writes all the rows of the view to a file.
The Recordings tab can replay a recording, open its folder and delete it.

### Recordings and replay

Record in the Connection or Export sheet writes what arrives into two CSV files in
`data\recordings\`, named after the start time:

- `recording_YYYYmmdd_HHMMSS_frames.csv`: every frame as it arrived (time, seconds since the
  start, sensor, resolution and up to 64 distances).
- `recording_YYYYmmdd_HHMMSS_kpi.csv`: one row of key figures per second.

Replay in the Connection sheet, or on the Recordings tab of the Data page (or `--replay FILE`),
plays a `*_frames.csv` file back at its own pace, as if the board were sending it; the link
line reads `REPLAY · <name>`.

## Where things are kept

The data folder is `data\` beside `MiningSentry.exe` when it can be written, else
`%LOCALAPPDATA%\MiningSentry`, else `%TEMP%\MiningSentry`. It holds:

| File or folder | What it is |
| --- | --- |
| `mining_sentry.db` | The history (SQLite, WAL mode); its tables are below. Only a serial port's data is stored: DEMO and replay write nothing. |
| `settings.json` | The settings, saved whenever one changes. |
| `window.json` | Where the window was and how large. |
| `mining_sentry.log` | The program log. Above 5 MB it is moved to `mining_sentry.log.1` and a new one is started. |
| `recordings\` | The recordings. |
| `webview\` | The window engine's own cache. |

### The database

| Table | One row for |
| --- | --- |
| `seconds` | every second: volume counted and on the belt, flow, speed, load centre, heights, warnings in force |
| `sensor_seconds` | every second and sensor: volume, peak, blocked zones, frame rate |
| `minutes` | every minute: volume, mass, time counted, speed, load centre and its swing, seconds with a warning |
| `warnings` | every warning: when it began and ended, and its text |
| `events` | connects, tares, resets, recordings, exports |
| `recordings` | every recording: when, its title, its file and its frames |

Rows of `seconds` and `sensor_seconds`, and warnings that have ended, are kept for 30 days (1 to
365, Retention in Settings) and are trimmed at the start and at midnight. Everything else is
kept. The hours and days of the Data page are added up from the minutes. With three sensors 30
days of seconds take about 1 GB and the longest retention, 365 days, about 12 GB, besides the
database's write-ahead log (`mining_sentry.db-wal`), which lies beside it.

To move the program and its history to another PC, copy the exe together with its `data\`
folder.

### The settings file

`settings.json` is the reference viewer's settings file with some keys of its own, from `theme`
on. A value that is missing or fails its check keeps the default, except that a count out of
range (`avg_samples`, `fill_around`) is clipped to its range; keys the program does not know
are ignored.

The files of the viewer itself are taken over as Coming from the viewer says, above.

| Key | Values (default) |
| --- | --- |
| `units` | `mm`, `cm`, `m`, `in`, `ft` (`mm`) |
| `palette` | `THERMAL`, `CLASSIC`, `BLUE`, or `AUTO`: THERMAL in the dark theme and BLUE in the light one (`AUTO`) |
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
| `tare` | the tare per sensor, written by the tare test and the tare sheets |
| `theme` | `dark`, `light`, `system` (`system`) |
| `retention_days` | days the per-second rows are kept, 1 to 365 (30) |
| `site_name` | shown in the title bar, at most 64 characters (empty) |
| `total_since` | local time the total counts from; the program writes it |
| `daily_reset` | time of the daily reset, `"HH:MM"`, or null for none (null) |
| `daily_reset_since` | local time the daily reset was last set; the program writes it |
| `settings_version` | version of the file, 2; the program writes it |

### Exports

Reports, workbooks, CSV files and pictures go to `exports\` beside the exe, or to `exports\`
inside the data folder when the exe's folder cannot be written. Files are named after the time
they were saved:

- Export sheet, the chosen period as a report (`report_<period>_YYYYmmdd_HHMMSS.pdf` and `.png`),
  as an Excel workbook (`workbook_<period>_YYYYmmdd_HHMMSS.xlsx`) or, with Export CSV, as five
  files `mining_sentry_<period>_YYYYmmdd_HHMMSS_<sheet>.csv`, one per sheet (Summary, Minutes,
  Hours, Days, Settings); the period is `since_reset`, `last_hour`, `today`, `last_24h` or `all`.
- Data page, Export CSV: `data_<tab>_<from>_<to>.csv`, the rows of the view with all their
  columns. The ends of the range are days (`YYYYmmdd`), or days and times (`YYYYmmdd_HHMMSS`)
  when it is not made of whole days; an open end reads `all`. A name that is taken gets a
  number, so no export replaces another.
- History page, Export volume CSV: `volume_log_YYYYmmdd_HHMMSS.csv`.
- Alerts page, Export CSV of the spike monitor: `spike_stats_YYYYmmdd_HHMMSS.csv`.
- Snapshot on the 3D card: `tof_snapshot_YYYYmmdd_HHMMSS.png`, a picture of the whole window, or
  of the 3D view alone when the window cannot be captured.

In a file of the seconds the columns of each sensor carry their unit: `vol_s1_mm3`,
`peak_s1_mm`, `rate_s1_hz` and `blocked_s1` (a number of zones), and so on for the others.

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

The screenshots are taken by hand and are not part of the tests. Install their browser with
`npm install --no-save playwright` and `npx playwright install chromium`, run `npm run build`,
serve the page in one terminal and take the pictures from another:

```
npx vite preview --port 4173 --strictPort
node e2e/screenshots.mjs http://localhost:4173 screenshots
```

The script writes a PNG picture of every page and sheet over simulated data, in the dark and
the light theme and at the smallest window size, into the folder named last (here
`screenshots\`). The 3D view is there on its own (`<theme>-3d-…`), without its mesh
(`<theme>-3d-no-mesh-…`) and without the footprints of the sensors (`<theme>-3d-no-coverage-…`).
The script fails when the page reaches outside its own address or logs an error, and when the Live
page scrolls or its profile is too low to read.

The workflow runs the interface tests, `cargo test` and clippy on Windows before every build.

## Not in this version

An installer, automatic updates, any networking, code signing, and macOS or Linux builds.
