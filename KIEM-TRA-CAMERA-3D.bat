@echo off
title Kiem tra camera 3D
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0depth3d\check-devices.ps1"
pause
