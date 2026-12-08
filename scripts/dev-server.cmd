@echo off
REM Start the Metro dev server (hot reload) for the Android dev-client build.
REM
REM Runs detached from any shell: the Bash/zsh tooling used here recycles
REM background jobs, which killed Metro and Gradle mid-run more than once.
REM `start "" /min` hands the process to Windows so it survives the caller.
REM
REM Usage: scripts\dev-server.cmd [port]

setlocal
set PORT=%1
if "%PORT%"=="" set PORT=8081

cd /d "%~dp0.."

echo Starting Metro on port %PORT% ...
start "Muse Metro :%PORT%" /min cmd /c "npx expo start --dev-client --port %PORT%"

echo.
echo Metro is starting in a minimised window titled "Muse Metro :%PORT%".
echo   reload app    : press "r" in that window
echo   open dev menu : Ctrl+M on the emulator
echo   connect app   : adb shell am start -a android.intent.action.VIEW ^
echo                   -d "museapp://expo-development-client/?url=http%%3A%%2F%%2F10.0.2.2%%3A%PORT%"
echo.
endlocal
