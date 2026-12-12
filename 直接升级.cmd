@echo off
setlocal
for /f "tokens=2 delims=:" %%c in ('chcp') do set "svlCodePage=%%c"
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0生成安装包.ps1" -NoPause -UpgradeInstalled %*
set "svlExitCode=%errorlevel%"
if not "%svlExitCode%"=="0" timeout /t 15 /nobreak >nul
chcp %svlCodePage% >nul
exit /b %svlExitCode%
