@echo off
cd /d "%~dp0"
echo Starting Realtime RS9N Direct Port 5005 Bridge (192.168.1.103:5005) -> Institute super30...
python sync_rs9n_realtime.py --ip 192.168.1.103 --port 5005 --machine-no 1 --interval 15 --institute super30 --strip-leading-zeros --backfill-today
if errorlevel 1 pause
