@echo off
cd /d "%~dp0"
echo Starting Case 1 Bridge: Realtime RS9N (192.168.1.103:4370) -> Institute super30...
python sync_rs9n_zk.py --ip 192.168.1.103 --port 4370 --institute super30 --strip-leading-zeros --backfill-today
if errorlevel 1 pause
