<#
  Setup cho Hand Physics Lab.

    .\setup.ps1                 # kiem tra moi truong + file + cong, tao shortcut Desktop
    .\setup.ps1 -Run            # setup xong thi chay luon ung dung (+ cau noi camera 3D neu co camera)
    .\setup.ps1 -Camera3D       # them: kiem tra chi tiet camera 3D, cai pyrealsense2; voi -Run: luon bat camera 3D
    .\setup.ps1 -NoCamera3D     # CHAY-LAB.bat khong tu bat cau noi camera 3D
    .\setup.ps1 -Port 8790      # chon cong cho app (mac dinh tu tim cong trong tu 8765)
    .\setup.ps1 -NoShortcut     # khong tao shortcut tren Desktop
    .\setup.ps1 -NoOrbbec       # bo qua phan camera Orbbec (driver + OpenNI2)

  Camera Orbbec: neu chua co driver, tu tim SensorDriver_*.exe (depth3d\driver, D:\astra-win32-driver-*,
  Downloads) va cai (hoi quyen Administrator). Chep san OpenNI2 tu SDK neu depth3d\OpenNI2 thieu.

  CHAY-LAB.bat = may chu app + cau noi camera 3D (thay cho CHAY-THU-Windows.bat + CHAY-CAMERA-3D.bat).

  Khong sua file nao cua ung dung. Chi tao: shortcut Desktop + CHAY-LAB.bat (chay dung cong da chon)
  + depth3d\driver (ban sao bo cai driver).
#>
param(
  [int]$Port = 0,
  [switch]$Run,
  [switch]$Camera3D,
  [switch]$NoShortcut,
  [switch]$NoOrbbec,
  [switch]$NoCamera3D
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
$script:fail = 0
$script:warn = 0

function Ok($m)   { Write-Host "  [OK]   $m" -ForegroundColor Green }
function Warn($m) { Write-Host "  [!]    $m" -ForegroundColor Yellow; $script:warn++ }
function Bad($m)  { Write-Host "  [LOI]  $m" -ForegroundColor Red; $script:fail++ }
function Step($m) { Write-Host ""; Write-Host "== $m" -ForegroundColor Cyan }

function Test-PortFree([int]$p) {
  try {
    $l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $p)
    $l.Start(); $l.Stop(); return $true
  } catch { return $false }
}

Write-Host ""
Write-Host "  HAND PHYSICS LAB - SETUP" -ForegroundColor White
Write-Host "  Thu muc: $root"

# ------------------------------------------------------------------ 1. may chu
Step "1. Moi truong chay"
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  $v = (& node --version).Trim()
  if ([int]($v.TrimStart('v').Split('.')[0]) -ge 16) { Ok "Node.js $v (dung server.mjs)" }
  else { Warn "Node.js $v qua cu (can >= 16). Se dung may chu PowerShell (serve.ps1)."; $node = $null }
} else {
  Warn "Khong co Node.js. Van chay duoc bang serve.ps1 (PowerShell), nhung Node nhanh va on dinh hon: https://nodejs.org"
}

$py = $null
foreach ($c in @(@('python'), @('py', '-3'))) {
  if (Get-Command $c[0] -ErrorAction SilentlyContinue) {
    try {
      $pv = & $c[0] @($c | Select-Object -Skip 1) --version 2>&1
      if ("$pv" -match 'Python 3\.(\d+)') { $py = $c; Ok "$pv (cho camera 3D - tuy chon)"; break }
    } catch {}
  }
}
if (-not $py) { Warn "Khong co Python 3: chi can neu dung camera 3D (depth3d). Webcam thuong van chay." }

$browser = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if ($browser) { Ok "Trinh duyet: $(Split-Path -Leaf $browser)" } else { Warn "Khong thay Chrome/Edge. Nen dung Chrome hoac Edge ban moi." }

# ------------------------------------------------------------------ 2. file
Step "2. File ung dung"
$required = @(
  'index.html', 'server.mjs', 'serve.ps1',
  'models\hand_landmarker.task', 'models\hands\left.glb', 'models\hands\right.glb',
  'mediapipe\wasm\vision_wasm_internal.js', 'mediapipe\wasm\vision_wasm_internal.wasm'
)
foreach ($f in $required) {
  if (Test-Path (Join-Path $root $f) -PathType Leaf) { Ok $f } else { Bad "Thieu $f" }
}

# moi file ma index.html tham chieu (src/href noi bo) phai ton tai
$html = Get-Content (Join-Path $root 'index.html') -Raw -ErrorAction SilentlyContinue
if ($html) {
  $refs = [regex]::Matches($html, '(?:src|href)="\./([^"?#]+)"') | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique
  foreach ($r in $refs) {
    if (Test-Path (Join-Path $root $r) -PathType Leaf) { Ok "index.html -> $r" } else { Bad "index.html tham chieu $r nhung file khong ton tai" }
  }
}
$tm = Get-Item (Join-Path $root 'models\hand_landmarker.task') -ErrorAction SilentlyContinue
if ($tm -and $tm.Length -lt 1MB) { Bad "models\hand_landmarker.task qua nho ($($tm.Length) byte) - file hong?" }

# ------------------------------------------------------------------ 3. cong
Step "3. Cong mang"
if ($Port -gt 0) {
  if (Test-PortFree $Port) { Ok "Cong $Port trong" } else { Bad "Cong $Port dang bi chiem. Chon cong khac (-Port ...)." }
} else {
  if (Test-PortFree 8765) { $Port = 8765; Ok "Cong 8765 trong (mac dinh)" }
  else {
    Warn "Cong 8765 dang bi chiem (Kineverse dashboard hoac Lab dang chay?)."
    $Port = (8790..8820 | Where-Object { Test-PortFree $_ } | Select-Object -First 1)
    if ($Port) { Ok "Dung cong $Port thay the" } else { Bad "Khong tim duoc cong trong trong 8790-8820" }
  }
}
if (-not (Test-PortFree 8766)) {
  Warn "Cong 8766 dang bi chiem (Kineverse Unity/mock hoac cau noi camera 3D dang chay). Camera 3D can cong nay - tat Kineverse truoc khi chay CHAY-CAMERA-3D.bat."
}

# ------------------------------------------------------------------ 4. Orbbec (driver + OpenNI2)
if (-not $NoOrbbec) {
  Step "4. Camera 3D Orbbec"

  # Driver: goi obdrv*.inf trong Driver Store (ten file khong bi dich nhu nhan cua pnputil)
  function Test-OrbbecDriver { ((pnputil /enum-drivers) | Out-String) -match 'obdrv\d*\.inf' }

  if (Test-OrbbecDriver) {
    Ok "Driver Orbbec da cai"
  } else {
    # Tim bo cai SensorDriver_*.exe: trong du an, cac thu muc giai nen o D:\, Downloads
    $search = @(
      (Join-Path $root 'depth3d\driver'),
      (Get-ChildItem 'D:\' -Directory -Filter 'astra-win32-driver*' -ErrorAction SilentlyContinue | ForEach-Object FullName),
      (Get-ChildItem 'D:\' -Directory -Filter 'Orbbec*' -ErrorAction SilentlyContinue | ForEach-Object FullName),
      (Join-Path $env:USERPROFILE 'Downloads')
    ) | Where-Object { $_ -and (Test-Path $_) }
    $installer = $search | ForEach-Object { Get-ChildItem $_ -Recurse -Depth 3 -Filter 'SensorDriver_*.exe' -File -ErrorAction SilentlyContinue } |
      Sort-Object { [version](($_.Name -replace '^SensorDriver_V?', '' -replace '\.exe$', '') -replace '[^\d.]', '') } -Descending -ErrorAction SilentlyContinue |
      Select-Object -First 1

    if (-not $installer) {
      Bad "Chua cai driver Orbbec va khong tim thay SensorDriver_*.exe."
      Write-Host "         Tai 'OpenNI SDK' / 'Astra driver' tai https://www.orbbec.com/developers/ ,"
      Write-Host "         chep SensorDriver_*.exe vao depth3d\driver\ roi chay lai SETUP.bat."
    } else {
      # Giu mot ban trong du an de lan sau / may khac khong phai tim lai
      $local = Join-Path $root 'depth3d\driver'
      if ($installer.DirectoryName -ne $local) {
        New-Item -ItemType Directory -Force $local | Out-Null
        Copy-Item $installer.FullName $local -Force
      }
      Write-Host "  Dang cai driver: $($installer.Name)"
      Write-Host "  -> Windows se hoi quyen Administrator (UAC): bam Yes." -ForegroundColor Yellow
      try {
        $p = Start-Process $installer.FullName -ArgumentList '/S' -Verb RunAs -Wait -PassThru
        if (-not (Test-OrbbecDriver)) {
          Write-Host "  Cai im lang chua xong - mo trinh cai dat, lam theo huong dan tren man hinh ..."
          Start-Process $installer.FullName -Verb RunAs -Wait
        }
      } catch {
        Bad "Khong chay duoc trinh cai driver (UAC bi tu choi?): $($_.Exception.Message)"
      }
      if (Test-OrbbecDriver) {
        Ok "Da cai driver Orbbec"
        Warn "Rut camera ra cam lai (nen khoi dong lai may) de Windows nhan driver moi."
      } elseif ($script:fail -eq 0) {
        Bad "Cai driver Orbbec chua thanh cong. Thu chay tay: $($installer.FullName)"
      }
    }
  }

  # Thiet bi dang cam?
  $ob = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -match 'VID_2BC5' })
  if ($ob.Count -eq 0) {
    Warn "Chua thay camera Orbbec dang cam (cam vao cong USB 3.0 roi chay KIEM-TRA-CAMERA-3D.bat)."
  } else {
    foreach ($d in $ob) {
      if ($d.Status -eq 'OK') { Ok "Thiet bi: $($d.FriendlyName)" }
      else { Warn "Thiet bi $($d.FriendlyName): trang thai $($d.Status) - rut ra cam lai / khoi dong lai may." }
    }
  }

  # OpenNI2 runtime cho bridge.py
  $oniDir = Join-Path $root 'depth3d\OpenNI2'
  if (Test-Path (Join-Path $oniDir 'OpenNI2.dll')) {
    Ok "OpenNI2.dll co san trong depth3d\OpenNI2"
  } else {
    $sdkDll = Get-ChildItem 'D:\' -Directory -Filter 'Orbbec_OpenNI*' -ErrorAction SilentlyContinue |
      ForEach-Object { Get-ChildItem $_.FullName -Recurse -Filter 'OpenNI2.dll' -File -ErrorAction SilentlyContinue } |
      Sort-Object { if ($_.FullName -match 'x64|64') { 0 } else { 1 } } | Select-Object -First 1
    if ($sdkDll) {
      New-Item -ItemType Directory -Force $oniDir | Out-Null
      Copy-Item (Join-Path $sdkDll.DirectoryName '*') $oniDir -Recurse -Force
      Ok "Da chep OpenNI2 tu $($sdkDll.DirectoryName)"
    } else {
      Bad "Thieu depth3d\OpenNI2\OpenNI2.dll. Giai nen Orbbec OpenNI SDK vao D:\ (thu muc Orbbec_OpenNI_...) roi chay lai."
    }
  }
}

# ------------------------------------------------------------------ 4b. kiem tra chi tiet camera 3D (tuy chon)
if ($Camera3D) {
  Step "4b. Camera 3D - kiem tra chi tiet"
  if (-not $py) {
    Bad "Can Python 3 de chay cau noi camera 3D: https://www.python.org (tick 'Add python.exe to PATH')."
  } else {
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'depth3d\check-devices.ps1')
    $realsense = Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -match 'VID_8086&PID_0B' }
    if ($realsense) {
      $pyArgs = @($py | Select-Object -Skip 1)
      & $py[0] @pyArgs -c "import pyrealsense2" 2>$null
      if ($LASTEXITCODE -eq 0) { Ok "pyrealsense2 da cai" }
      else {
        Write-Host "  Dang cai pyrealsense2 ..."
        & $py[0] @pyArgs -m pip install --user --disable-pip-version-check pyrealsense2
        if ($LASTEXITCODE -eq 0) { Ok "Da cai pyrealsense2" } else { Bad "Khong cai duoc pyrealsense2" }
      }
    }
  }
}

# ------------------------------------------------------------------ 5. launcher + shortcut
Step "5. Launcher"
$launcher = Join-Path $root 'CHAY-LAB.bat'
# Cau noi camera 3D (thay CHAY-CAMERA-3D.bat): mo cua so rieng khi co camera 3D dang cam
# (Orbbec 2BC5, PrimeSense/Xtion 1D27, RealSense 8086:0Bxx). "CHAY-LAB.bat 3d" = luon bat.
$bridgeBlock = ''
if ($py -and -not $NoCamera3D) {
  $pyCmd = ($py -join ' ')
  $bridgeBlock = @"
set CAM3D=%1
if /i not "%CAM3D%"=="3d" (
  powershell -NoProfile -Command "if (Get-PnpDevice -PresentOnly -EA 0 | ? InstanceId -match 'VID_(2BC5|1D27)|VID_8086&PID_0B') { exit 0 } else { exit 1 }"
  if not errorlevel 1 set CAM3D=3d
)
if /i "%CAM3D%"=="3d" (
  echo  Camera 3D: mo cau noi o cua so rieng ^(cong 8766^).
  start "Hand Physics Lab - Camera 3D" /d "%~dp0depth3d" cmd /k $pyCmd bridge.py --install
)
"@
}
@"
@echo off
title Hand Physics Lab (cong $Port)
cd /d "%~dp0"
$bridgeBlock
where node >nul 2>nul
if not errorlevel 1 (
  node server.mjs $Port
  exit /b %errorlevel%
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port $Port
"@ | Set-Content -Path $launcher -Encoding ASCII
Ok "Tao CHAY-LAB.bat (cong $Port$(if ($bridgeBlock) { ', tu bat camera 3D khi co camera cam' }))"

if (-not $NoShortcut) {
  try {
    $desktop = [Environment]::GetFolderPath('Desktop')
    $ws = New-Object -ComObject WScript.Shell
    $lnk = $ws.CreateShortcut((Join-Path $desktop 'Hand Physics Lab.lnk'))
    $lnk.TargetPath = $launcher
    $lnk.WorkingDirectory = $root
    $lnk.Description = 'Hand Physics Lab'
    $lnk.Save()
    Ok "Shortcut Desktop: Hand Physics Lab"
  } catch { Warn "Khong tao duoc shortcut: $_" }
}

# ------------------------------------------------------------------ ket qua
Write-Host ""
if ($script:fail -gt 0) {
  Write-Host "  SETUP CHUA XONG: $($script:fail) loi, $($script:warn) canh bao. Sua cac muc [LOI] o tren roi chay lai." -ForegroundColor Red
  exit 1
}
Write-Host "  SETUP XONG ($($script:warn) canh bao)." -ForegroundColor Green
Write-Host "  Chay app:       CHAY-LAB.bat (hoac shortcut Desktop)  ->  http://localhost:$Port/"
if ($bridgeBlock) {
  Write-Host "  Camera 3D:      tu bat cung app khi camera dang cam ('CHAY-LAB.bat 3d' de luon bat)."
  Write-Host "                  Trong app bam 'Camera 3D'. Cong 8766 phai trong (tat Kineverse truoc)."
}
Write-Host ""

if ($Run) {
  $runArgs = if ($Camera3D) { '3d' } else { '' }
  & cmd /c "`"$launcher`" $runArgs"
}
