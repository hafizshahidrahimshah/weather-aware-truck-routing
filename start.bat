@echo off
rem Sets up the app the first time, then starts it at http://localhost:8000
cd /d "%~dp0"
if not exist logs mkdir logs
echo Started %date% %time% > logs\setup.log

set "PY=py -3"
%PY% --version >nul 2>&1 || set "PY=python"
%PY% -c "import sys; print(sys.version); sys.exit(sys.version_info < (3, 12))" >> logs\setup.log 2>&1
if errorlevel 1 (
  echo Python 3.12 or newer was not found. Get it from https://www.python.org/downloads/
  goto failed
)
call node --version >> logs\setup.log 2>&1
if errorlevel 1 (
  echo Node.js was not found. Get it from https://nodejs.org/
  goto failed
)

echo [1/4] Installing the backend...
if not exist backend\.venv %PY% -m venv backend\.venv >> logs\setup.log 2>&1
backend\.venv\Scripts\python -m pip install -r backend\requirements.txt >> logs\setup.log 2>&1
if errorlevel 1 goto failed

echo [2/4] Installing the frontend. This can take a few minutes...
cd frontend
if not exist node_modules\.bin\vite.cmd call npm ci >> ..\logs\setup.log 2>&1
if errorlevel 1 goto failed_frontend
echo [3/4] Building the frontend...
call npm run build >> ..\logs\setup.log 2>&1
if errorlevel 1 goto failed_frontend
cd ..

set DEBUG=1
set PYTHONUNBUFFERED=1
cd backend
echo [4/4] Running the tests...
.venv\Scripts\python manage.py test > ..\logs\tests.log 2>&1
if errorlevel 1 echo Some tests failed. See logs\tests.log

echo.
echo The app is at http://localhost:8000
echo Keep this window open. Close it to stop the app.
start "" /min cmd /c "timeout /t 5 /nobreak >nul & start http://localhost:8000"
.venv\Scripts\python manage.py runserver 8000 > ..\logs\server.log 2>&1
cd ..
goto failed

:failed_frontend
cd ..
:failed
echo.
echo The app stopped. Details are in the logs folder.
echo FAILED >> logs\setup.log
pause
