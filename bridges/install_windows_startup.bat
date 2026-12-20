@echo off
setlocal
set BRIDGE_DIR=%~dp0
cd /d "%BRIDGE_DIR%"
echo ============================================================
echo Attendance Bridge Auto-Start Setup (Windows Startup Folder)
echo ============================================================
echo.
echo Choose which Reception PC launcher should start automatically when Windows logs in:
echo   [1] start_rs9n_5005_direct.bat  (RS9N Port 5005 Direct LAN - Recommended)
echo   [2] start_case1_rs9n_4370.bat   (RS9N Port 4370 ZK)
echo   [3] start_case2_attendancetracker_db.bat (AttendanceTracker Local DB)
echo.
set /p CHOICE="Enter 1, 2, or 3 [default 1]: "
if "%CHOICE%"=="" set CHOICE=1

set TARGET_BAT=start_rs9n_5005_direct.bat
if "%CHOICE%"=="2" set TARGET_BAT=start_case1_rs9n_4370.bat
if "%CHOICE%"=="3" set TARGET_BAT=start_case2_attendancetracker_db.bat

set STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup
set LAUNCHER_CMD=%STARTUP_DIR%\AttendanceBridge_AutoStart.cmd

(
  echo @echo off
  echo cd /d "%BRIDGE_DIR%"
  echo start "Attendance Bridge" /min "%TARGET_BAT%"
) > "%LAUNCHER_CMD%"

echo.
echo [OK] Auto-start installed at:
echo      "%LAUNCHER_CMD%"
echo      Whenever the Reception PC starts and signs in, "%TARGET_BAT%"
echo      will run minimized and flush all offline punches automatically.
echo.
pause
