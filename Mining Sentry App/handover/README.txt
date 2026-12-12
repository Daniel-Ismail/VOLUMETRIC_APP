MINING SENTRY
=============

This folder is the Mining Sentry desktop program for Windows. It shows the
conveyor belt seen by the three distance sensors: the 3D and top views, the
key figures, belt speed and flow, the volume history, tare, filter, dashboard,
spike monitor, CSV exports and recordings.
Nothing needs to be installed: keep the files of this folder together and
start the program from here. The folder can live anywhere, also on a USB stick.

What is in the folder
---------------------
  MiningSentry.exe   the program
  WebView2\          the window engine the program draws its window with
  data\              the program's database, settings and recordings
  README.txt         this text

How to start
------------
Double-click MiningSentry.exe.

The program is not signed, so the first time Windows may show a blue
"Windows protected your PC" notice (SmartScreen). Click "More info", then
"Run anyway". Windows remembers the choice for this copy of the program.

Where the data goes
-------------------
The database (mining_sentry.db), the settings (settings.json), the recordings
and the program's log are kept in the data\ folder beside MiningSentry.exe.
When that folder cannot be written (a read-only drive, a protected folder), the
program uses %LOCALAPPDATA%\MiningSentry instead.

CSV exports and pictures go to the exports\ folder beside MiningSentry.exe,
or to the exports folder inside the data folder when the program folder cannot
be written.

To move the program and its history to another PC, copy the whole folder.

Keys
----
  Space   pause or resume the display
  R       reset the 3D view
  M       spike monitor
  D       dashboard
  E       export
  ?       list of all shortcuts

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
