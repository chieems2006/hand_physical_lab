# Kiem tra camera 3D (camera do sau) dang cam vao may.
#   powershell -ExecutionPolicy Bypass -File check-devices.ps1          -> bao cao de doc
#   powershell -ExecutionPolicy Bypass -File check-devices.ps1 -Json    -> JSON (cau noi Python dung)
param([switch]$Json, [int]$BridgePort = 8766)

$ErrorActionPreference = 'SilentlyContinue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

# Hang camera do sau / camera 3D pho bien, theo USB Vendor ID.
$vendors = @{
  '2BC5' = 'Orbbec'
  '1D27' = 'PrimeSense / ASUS Xtion'
  '8086' = 'Intel RealSense'
  '045E' = 'Microsoft Kinect'
  '2B03' = 'Stereolabs ZED'
  '03E7' = 'Luxonis OAK'
  '2936' = 'Ultraleap'
  'F182' = 'Leap Motion'
}
$kinectPids = @('02AE','02AD','02BF','02C4','02D8','02D9','097A','097B','097C','097D','097E')
$codeText = @{
  0  = 'OK'
  1  = 'Thiet bi chua duoc cau hinh dung'
  3  = 'Driver bi hong hoac thieu bo nho'
  10 = 'Thiet bi khong khoi dong duoc'
  14 = 'Can khoi dong lai may'
  18 = 'Can cai lai driver'
  19 = 'Loi registry cua driver'
  21 = 'Windows dang go thiet bi'
  22 = 'Thiet bi dang bi tat (Disabled)'
  24 = 'Thiet bi chua san sang / thieu driver'
  28 = 'Chua cai driver'
  31 = 'Windows khong tai duoc driver'
  32 = 'Dich vu driver bi tat'
  39 = 'Driver bi hong hoac thieu'
  43 = 'Windows da dung thiet bi vi no bao loi'
  45 = 'Thiet bi da bi rut ra'
  52 = 'Driver chua duoc ky so'
}

function Get-Role($d) {
  $name = [string]$d.Name
  if ($name -match 'Depth|Sensor|NUI|Stereo|Leap|Ultraleap|Movidius|Myriad') { return 'depth' }
  if ($d.PNPClass -in @('Camera','Image')) { return 'color' }
  if ($d.PNPClass -in @('MEDIA','AudioEndpoint') -or $name -match 'Audio|Microphone') { return 'audio' }
  if ($name -match 'Composite|Hub') { return 'usb' }
  return 'other'
}

$devices = @()
foreach ($d in (Get-CimInstance Win32_PnPEntity)) {
  $id = [string]$d.PNPDeviceID
  if ($id -notmatch 'VID_([0-9A-F]{4})&PID_([0-9A-F]{4})') { continue }
  $vid = $Matches[1]; $prod = $Matches[2]
  if (-not $vendors.ContainsKey($vid)) { continue }
  $name = [string]$d.Name
  if ($vid -eq '8086' -and $name -notmatch 'RealSense') { continue }
  if ($vid -eq '045E' -and $name -notmatch 'Kinect|Depth|NUI' -and $prod -notin $kinectPids) { continue }
  $code = [int]$d.ConfigManagerErrorCode
  $devices += [pscustomobject]@{
    name    = $name
    vendor  = $vendors[$vid]
    vid     = $vid
    pid     = $prod
    role    = Get-Role $d
    class   = [string]$d.PNPClass
    service = [string]$d.Service
    code    = $code
    problem = if ($codeText.ContainsKey($code)) { $codeText[$code] } else { "Ma loi $code" }
    ok      = ($code -eq 0)
    id      = $id
  }
}

# Thu vien OpenNI2 (Orbbec Astra / Xtion / Kinect qua OpenNI) - tim OpenNI2.dll 64-bit.
$openniDll = $null
$roots = @($env:OPENNI2_REDIST64, $env:OPENNI2_REDIST, (Join-Path $here 'OpenNI2'), 'C:\Program Files\OpenNI2', 'C:\Program Files\Orbbec') | Where-Object { $_ -and (Test-Path $_) }
foreach ($r in $roots) {
  $hit = Get-ChildItem -Path $r -Filter 'OpenNI2.dll' -Recurse -Depth 6 -File | Sort-Object { if ($_.FullName -match 'x64|64') { 0 } else { 1 } } | Select-Object -First 1
  if ($hit) { $openniDll = $hit.FullName; break }
}

# Cau noi Python (bridge.py) dang chay?
$bridge = [pscustomobject]@{ running = $false; port = $BridgePort; status = $null }
try {
  $bridge.status = Invoke-RestMethod -Uri "http://127.0.0.1:$BridgePort/status" -TimeoutSec 2
  $bridge.running = $true
} catch {}

$python = $null
foreach ($c in @('python','py')) { $cmd = Get-Command $c -ErrorAction SilentlyContinue; if ($cmd) { $python = $cmd.Source; break } }

$depthDevs = @($devices | Where-Object { $_.role -eq 'depth' })
$colorDevs = @($devices | Where-Object { $_.role -eq 'color' })
$verdict =
  if ($devices.Count -eq 0) { 'no_device' }
  elseif ($depthDevs | Where-Object { $_.code -in @(28, 1, 18, 24, 31, 39) }) { 'driver_missing' }
  elseif ($depthDevs | Where-Object { -not $_.ok }) { 'device_error' }
  elseif ($depthDevs.Count -eq 0) { 'depth_not_found' }
  else { 'ok' }

$report = [pscustomobject]@{
  verdict   = $verdict
  devices   = $devices
  openni    = [pscustomobject]@{ found = [bool]$openniDll; dll = $openniDll }
  python    = $python
  bridge    = $bridge
  checkedAt = (Get-Date).ToString('s')
}

if ($Json) { $report | ConvertTo-Json -Depth 6 -Compress; exit 0 }

function Line($color, $text) { Write-Host $text -ForegroundColor $color }
Write-Host ''
Line Cyan '=== KIEM TRA CAMERA 3D ==='
Write-Host ''
if ($devices.Count -eq 0) {
  Line Yellow 'Khong thay camera 3D nao (Orbbec, RealSense, Kinect, Xtion, ZED, OAK, Leap).'
  Write-Host  '  - Kiem tra cap USB, thu cong USB khac (uu tien cong USB 3.0 mau xanh).'
  Write-Host  '  - Mot so camera can nguon rieng (Kinect v2, Azure Kinect).'
} else {
  foreach ($d in $devices) {
    $c = if ($d.ok) { 'Green' } else { 'Red' }
    $tag = switch ($d.role) { 'depth' { 'DO SAU ' } 'color' { 'MAU    ' } 'audio' { 'AM THANH' } 'usb' { 'USB    ' } default { 'KHAC   ' } }
    Line $c ("  [{0}] {1}  ({2}, VID {3} PID {4})  ->  {5}" -f $tag, $d.name, $d.vendor, $d.vid, $d.pid, $d.problem)
  }
}
Write-Host ''
Line Cyan '--- Ket luan ---'
switch ($verdict) {
  'ok'              { Line Green 'Cam bien do sau da nhan driver va san sang.' }
  'driver_missing'  {
    Line Red 'Cam bien do sau CHUA CO DRIVER (Windows chi thay phan camera mau).'
    if ($devices | Where-Object { $_.vid -eq '2BC5' }) {
      Write-Host '  Cach sua cho Orbbec Astra / Astra Pro:'
      Write-Host '   1. Vao trang Orbbec Developers, tai "OpenNI SDK" (OpenNI2) cho Windows.'
      Write-Host '   2. Giai nen, chay file cai driver "SensorDriver_*.exe" trong thu muc Driver (quyen Admin).'
      Write-Host '   3. Rut camera ra cam lai, chay lai file kiem tra nay.'
      Write-Host '   4. Chep thu muc SDK (co OpenNI2.dll) vao:  depth3d\OpenNI2'
    } elseif ($devices | Where-Object { $_.vid -eq '8086' }) {
      Write-Host '  Cai Intel RealSense SDK 2.0 (Intel RealSense Viewer) roi cam lai camera.'
    } else {
      Write-Host '  Cai driver/SDK cua hang san xuat camera roi cam lai camera.'
    }
  }
  'device_error'    { Line Red 'Cam bien do sau bao loi. Rut ra cam lai, doi cong USB, hoac cai lai driver.' }
  'depth_not_found' { Line Yellow 'Thay camera cua hang 3D nhung khong thay phan cam bien do sau. Thu rut ra cam lai.' }
  'no_device'       { Line Yellow 'Chua co camera 3D. Ung dung van chay binh thuong bang webcam thuong.' }
}
Write-Host ''
if ($devices | Where-Object { $_.vid -in @('2BC5','1D27','045E') }) {
  if ($openniDll) { Line Green "  OpenNI2: tim thay $openniDll" }
  else { Line Yellow '  OpenNI2: chua tim thay OpenNI2.dll (chep thu muc SDK Orbbec vao depth3d\OpenNI2).' }
}
if ($python) { Line Green "  Python: $python" } else { Line Yellow '  Python: chua cai (can Python 3.9+ de chay cau noi camera 3D).' }
if ($bridge.running) {
  $s = $bridge.status
  Line Green ("  Cau noi camera 3D: DANG CHAY (cong {0}) - {1}" -f $BridgePort, $(if ($s.streaming) { "dang truyen do sau: $($s.device.name)" } else { "chua truyen: $($s.error)" }))
} else {
  Line Yellow "  Cau noi camera 3D: chua chay (mo CHAY-CAMERA-3D.bat)."
}
Write-Host ''
