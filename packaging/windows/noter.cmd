@echo off
rem noter: starts Noter and opens files in it, from a terminal (Linux's is packaging/linux/noter).
rem
rem   noter                         start Noter, or bring it forward
rem   noter plan.mpp note.md ...    open these files
rem   noter generate plugin NAME    scaffold a plugin; "noter --help-cli" for more
setlocal
if "%~1"=="generate" goto cli
if "%~1"=="plugin" goto cli
if "%~1"=="--help-cli" goto cli
start "" "%~dp0noter-tauri.exe" %*
exit /b 0
:cli
"%~dp0noter-tauri.exe" --cli %*
exit /b %errorlevel%
