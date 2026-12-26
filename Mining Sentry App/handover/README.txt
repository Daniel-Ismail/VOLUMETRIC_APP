MINING SENTRY
=============

This folder is the Mining Sentry desktop program for Windows. It shows a
conveyor belt as the three distance sensors of the test board see it: the load
in 3D and from above, the volume on the belt, the flow, the belt speed and the
volume carried. It keeps the history in a database of its own that can be
looked through row by row, and writes reports, Excel workbooks, CSV files and
recordings.
Nothing needs to be installed: keep the files of this folder together and
start the program from here. The folder can live anywhere, also on a USB stick.

What is in the folder
---------------------
  MiningSentry.exe   the program
  WebView2\          the window engine the program draws its window with
  data\              the program's database, settings and recordings
  README.txt         this text

What it needs
-------------
Windows 10 or 11, 64-bit, and for live data the test board on a USB serial
port. The program makes no network requests.

How to start
------------
Double-click MiningSentry.exe. Run one copy of it at a time.

The program is not signed, so the first time Windows may show a blue
"Windows protected your PC" notice (SmartScreen). Click "More info", then
"Run anyway". Windows remembers the choice for this copy of the program.

At the first start the window fills the screen; after that it opens where it
was closed.

The program opens the board's serial port by itself. To choose another one,
click the link in the title bar, pick the COM port (Scan looks again) and press
Connect. Demo, in the same place, shows a simulated belt without the board;
nothing of it is stored.

The volume is counted only while a belt speed is in force: typed, sent by the
board or measured from the load. The button on the speed figure of the Live
page sets which.

Coming from the viewer
----------------------
The settings and the history of the Python viewer (tof_belt_viewer.py) can be
taken over. Open Settings; the Data card has two buttons under "From the
Python viewer". Both files lie beside the viewer.

  Import settings and tare...   takes mining_sentry.json: the settings, and the
                                tare of each resolution. A value that fails its
                                check is left out and the one in force stays; a
                                tare for another number of sensors is skipped.
  Import volume history...      takes mining_sentry_volume.csv: its minutes are
                                added to the history. A minute that is stored
                                already stays as it is. Lines that are
                                malformed, given twice or dated in the future
                                are skipped, and the message says how many of
                                each.

The counted total grows by the imported minutes that lie after its start.
Importing the same file again adds nothing. The viewer's files are only read.

The pages
---------
The sidebar has six pages. A card with two arrows in its corner can be made to
fill its page and put back again. History and Alerts also open in a window of
their own beside the main one ("Open in a window" at the top of the page).

  Live      five figures: the volume on the belt, the flow, the belt speed, the
            height of the load (peak, mean and the share of the belt it covers)
            and the total; the belt in 3D, from above with the gauge of the belt
            tracking under it, and as a profile; the state of each sensor with
            the volume it sees, and the last events
  Sensors   each sensor's zones and figures, its raw distances and its tare; how
            the sensors are joined where they overlap; the outlier filter, the
            tare test and the serial console
  Data      every stored row as a table: seconds, minutes, hours, days, events,
            warnings and recordings
  History   the volume per minute, hour or day, the key figures, the trends of
            the last ten minutes and the belt tracking
  Alerts    the warnings now in force, the past ones and the spike monitor
  Settings  belt geometry, speed and density, tracking limits, the daily reset;
            theme, units, palette and site name; how long data is kept and
            where; the connection

Four sheets slide in from the right over any page: Connection (click the link
in the title bar), Export (the Export button or E), Adjust (the Adjust button
of the 3D view or A), which holds the colour, filter, belt and units controls,
and Keyboard shortcuts (?).

On the Data page a range of time and a tab choose what is shown. A click on a
column's title sorts by it, the button beside it filters it, and Columns
chooses which columns are there. The bottom row totals everything the filters
let through. Export CSV writes all the rows of the view to a file.

Exports
-------
The Export sheet (the Export button in the title bar, or E) writes the figures
of a period: since the reset, the last hour, today, the last 24 hours, or all.
In the names, <period> is since_reset, last_hour, today, last_24h or all, and
the time of saving follows it.

  Report      one page to print and the same page as a picture:
              report_<period>_YYYYmmdd_HHMMSS.pdf and .png
  Workbook    an Excel file with the sheets Summary, Minutes, Hours, Days and
              Settings: workbook_<period>_YYYYmmdd_HHMMSS.xlsx
  Export CSV  the same five sheets, a file each:
              mining_sentry_<period>_YYYYmmdd_HHMMSS_<sheet>.csv

Record, in the same sheet, writes what arrives from the board to the recordings
folder. Open folder shows the files. Snapshot, on the 3D view, saves a picture
of the window: tof_snapshot_YYYYmmdd_HHMMSS.png.

The total
---------
The total counts the volume carried since it was last started again, and it
survives a restart of the program. Reset on the Live page starts it again by
hand. With Daily total reset in Settings it starts again by itself at the
chosen time every day; a reset missed while the program was closed is made up
for at the next start.

Keys
----
  Space    pause or resume
  R        reset the 3D view
  1 to 6   the pages, in the sidebar's order
  M        Alerts, with the spike monitor
  D        History
  E        export
  A        adjust the view, filter, belt and units
  ?        the list of shortcuts
  Esc      close a sheet, or put a maximised card back

Where things are kept
---------------------
The data\ folder beside MiningSentry.exe holds:

  mining_sentry.db    the history: a row for every second, minute, event,
                      warning and recording
  settings.json       the settings
  window.json         where the window was and how large
  mining_sentry.log   the program's log
  recordings\         the recordings
  webview\            the window engine's own cache

When that folder cannot be written (a read-only drive, a protected folder), the
program uses %LOCALAPPDATA%\MiningSentry instead, and the line at the bottom of
the window says so.

The seconds and the warnings that have ended are kept for 30 days (1 to 365,
Retention in Settings); everything else is kept. 30 days of seconds take about
1 GB, 365 days about 12 GB: leave that much room on a USB stick.

Reports, workbooks, CSV files and pictures go to the exports\ folder beside
MiningSentry.exe, or to the exports folder inside the data folder when the
program folder cannot be written.

To move the program and its history to another PC, close the program and copy
the whole folder.

When the window does not open
-----------------------------
1. If the file WebView2-Setup.exe is in this folder, double-click it once and
   let it finish, then start MiningSentry.exe again.
2. Otherwise install the Microsoft Edge WebView2 Runtime (search for
   "WebView2 Runtime" on microsoft.com) or bring Windows up to date with
   Windows Update, then start MiningSentry.exe again.
3. If the window still does not appear, the file mining_sentry.log says what
   went wrong. It is in the data\ folder beside MiningSentry.exe, else in
   %LOCALAPPDATA%\MiningSentry, else in %TEMP%\MiningSentry (the Windows temp
   folder).
