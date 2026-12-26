MINING SENTRY
=============

This folder is the Mining Sentry desktop program for Windows. It shows a
conveyor belt as the three distance sensors of the test board see it: the load
in 3D and from above, the volume on the belt, the flow, the belt speed and the
volume carried. It keeps the history in a database of its own that can be
looked through row by row, and writes CSV exports and recordings.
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

The program opens the board's serial port by itself. To choose another one,
click the link in the title bar, pick the COM port (Scan looks again) and press
Connect. Demo, in the same place, shows a simulated belt without the board;
nothing of it is stored.

The volume is counted only while a belt speed is in force: typed, sent by the
board or measured from the load. The button on the speed figure of the Live
page sets which.

The pages
---------
The sidebar has six pages. A card with two arrows in its corner can be made to
fill its page and put back again.

  Live      the volume on the belt, the flow, the belt speed and the total; the
            belt in 3D, from above and as a profile; the state of each sensor
            and the last events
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

CSV exports and pictures go to the exports\ folder beside MiningSentry.exe,
or to the exports folder inside the data folder when the program folder cannot
be written.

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
