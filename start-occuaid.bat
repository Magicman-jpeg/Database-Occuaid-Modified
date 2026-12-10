@echo off
setlocal EnableExtensions EnableDelayedExpansion
rem One-click local OccuAid server (PHP built-in server + SQLite).
rem Usage: start-occuaid.bat [lan]
rem   lan        listen on all interfaces so other devices on the same Wi-Fi can connect
rem   PHP_BIN    optional environment variable with the full path to php.exe
rem   PORT       optional first port to try (default 8000)
rem   NO_BROWSER=1 does not open the browser

cd /d "%~dp0"

set "LAN=0"
if /i "%~1"=="lan" set "LAN=1"
if /i "%~1"=="--lan" set "LAN=1"
if /i "%~1"=="/?" goto :usage
if /i "%~1"=="--help" goto :usage

rem --- find PHP ---
set "PHP=%PHP_BIN%"
if not defined PHP set "PHP=php"
"%PHP%" -v >nul 2>&1
if errorlevel 1 (
  if exist "C:\xampp\php\php.exe" (
    set "PHP=C:\xampp\php\php.exe"
  ) else (
    goto :nophp
  )
)
"%PHP%" -v >nul 2>&1
if errorlevel 1 goto :nophp

rem --- check the SQLite extension ---
"%PHP%" -m | findstr /i /b /c:"pdo_sqlite" >nul
if errorlevel 1 (
  echo PHP was found ^(!PHP!^) but the pdo_sqlite extension is missing.
  echo In XAMPP it is on by default. With php.net, remove the ";" before
  echo extension=pdo_sqlite and extension=sqlite3 in php.ini.
  goto :fail
)

rem --- pick the first free port ---
if not defined PORT set "PORT=8000"
set "START_PORT=%PORT%"
set /a TRIES=0
:portloop
netstat -an | findstr /r /c:":!PORT! .*LISTENING" >nul
if not errorlevel 1 (
  set /a PORT+=1
  set /a TRIES+=1
  if !TRIES! geq 100 (
    echo No free port found starting at %START_PORT%.
    goto :fail
  )
  goto :portloop
)
if not "!PORT!"=="%START_PORT%" echo Port %START_PORT% is already in use, using port !PORT! instead.

set "HOST=127.0.0.1"
if "%LAN%"=="1" set "HOST=0.0.0.0"

if not exist "data" mkdir "data"
set "OCCUAID_ENV=demo"
set "OCCUAID_DB=%~dp0data\occuaid.db"
if not defined PHP_CLI_SERVER_WORKERS set "PHP_CLI_SERVER_WORKERS=4"

set "URL=http://localhost:!PORT!/"
echo.
echo OccuAid is starting at: !URL!
if "%LAN%"=="1" (
  set "LANIP="
  for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do if not defined LANIP set "LANIP=%%a"
  if defined LANIP (
    set "LANIP=!LANIP: =!"
    echo On your network:       http://!LANIP!:!PORT!/
  ) else (
    echo On your network:       http://^<this-computer-ip^>:!PORT!/
  )
  echo Other devices on the same Wi-Fi can open that address. They all share this one server.
)
echo.
echo Demo accounts:
echo   admitting   / Admitting2025!
echo   supervisor  / Supervisor2025!
echo   admin       / Admin2025!
echo.
echo Close this window or press Ctrl+C to stop the server.
echo.

if not "%NO_BROWSER%"=="1" start "" /min cmd /c ping -n 3 127.0.0.1 ^>nul ^& start "" !URL!

"%PHP%" -S !HOST!:!PORT! php\router.php
goto :end

:nophp
echo PHP was not found.
echo Install PHP 8 with the SQLite extension, then run this again:
echo   XAMPP:   https://www.apachefriends.org  ^(installs to C:\xampp\php\php.exe^)
echo   php.net: https://windows.php.net/download  ^(set PHP_BIN to the full path of php.exe^)
goto :fail

:usage
echo Usage: start-occuaid.bat [lan]
echo   lan   let other devices on the same Wi-Fi connect
goto :end

:fail
echo.
pause
endlocal
exit /b 1

:end
endlocal
