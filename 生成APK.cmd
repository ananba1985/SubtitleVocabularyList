@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\android-development.ps1" -Mode Apk
set "svlExitCode=%errorlevel%"
if not "%svlExitCode%"=="0" (
    pause
    exit /b %svlExitCode%
)
if /i not "%~1"=="-NoOpen" explorer.exe /select,"%~dp0release\android\SubtitleVocabularyList_arm64.apk"
exit /b 0
