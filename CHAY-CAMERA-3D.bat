@echo off
title Hand Physics Lab - Camera 3D
cd /d "%~dp0depth3d"
set PY=
where python >nul 2>nul && set PY=python
if not defined PY where py >nul 2>nul && set PY=py -3
if not defined PY (
  echo Chua cai Python. Tai Python 3 tai python.org ^(tick "Add python.exe to PATH"^), roi chay lai file nay.
  pause
  exit /b 1
)
echo.
echo  Cau noi camera 3D cho Hand Physics Lab
echo  - Giu cua so nay mo trong khi dung ung dung (mo them CHAY-THU-Windows.bat).
echo  - Trong ung dung, bam nut "Camera 3D" de kiem tra ket noi.
echo.
%PY% bridge.py --install %*
pause
