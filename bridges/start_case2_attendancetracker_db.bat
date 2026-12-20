@echo off
cd /d "%~dp0"
echo Starting Case 2 Bridge: AttendanceTracker 11.8 DB Watcher -> Institute super30...
python sync_attendancetracker_db.py --institute super30 --strip-leading-zeros --backfill-today
if errorlevel 1 pause
