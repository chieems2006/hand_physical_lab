@echo off
title Hand Physics Lab (cong 8791)
cd /d "%~dp0"
set CAM3D=%1
if /i not "%CAM3D%"=="3d" (
  powershell -NoProfile -Command "if (Get-PnpDevice -PresentOnly -EA 0 | ? InstanceId -match 'VID_(2BC5|1D27)|VID_8086&PID_0B') { exit 0 } else { exit 1 }"
  if not errorlevel 1 set CAM3D=3d
)
if /i "%CAM3D%"=="3d" (
  echo  Camera 3D: mo cau noi o cua so rieng ^(cong 8766^).
  start "Hand Physics Lab - Camera 3D" /d "%~dp0depth3d" cmd /k python bridge.py --install
)
where node >nul 2>nul
if not errorlevel 1 (
  node server.mjs 8791
  exit /b %errorlevel%
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port 8791
