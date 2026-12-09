param([int]$Port = 8765, [switch]$NoBrowser)

$root = [IO.Path]::GetFullPath((Split-Path -Parent $MyInvocation.MyCommand.Path)) + [IO.Path]::DirectorySeparatorChar
$mime = @{
  '.html'='text/html; charset=utf-8'; '.js'='text/javascript'; '.mjs'='text/javascript'; '.css'='text/css'
  '.wasm'='application/wasm'; '.json'='application/json'; '.glb'='model/gltf-binary'; '.task'='application/octet-stream'
  '.svg'='image/svg+xml'; '.png'='image/png'; '.jpg'='image/jpeg'; '.txt'='text/plain; charset=utf-8'; '.mp4'='video/mp4'
}
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try {
  $listener.Start()
} catch {
  Write-Host "Khong mo duoc cong $Port (co the dang duoc dung). Dong cua so cu roi thu lai." -ForegroundColor Red
  Read-Host 'Nhan Enter de thoat'
  exit 1
}

Write-Host ""
Write-Host "  Hand Physics Lab dang chay tai:  http://localhost:$Port/" -ForegroundColor Green
Write-Host "  Giu cua so nay mo trong khi dung app. Dong cua so de tat."
Write-Host ""
if (-not $NoBrowser) { Start-Process "http://localhost:$Port/" }

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart('/'))
    if ($path -eq '') { $path = 'index.html' }
    $file = [IO.Path]::GetFullPath((Join-Path $root $path))
    $res = $ctx.Response
    try {
      if ($file.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path $file -PathType Leaf)) {
        $ext = [IO.Path]::GetExtension($file).ToLowerInvariant()
        $res.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
        $bytes = [IO.File]::ReadAllBytes($file)
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $res.StatusCode = 404
      }
    } catch {
      Write-Warning "Khong phuc vu duoc '$path': $_"
      $res.StatusCode = 500
    } finally {
      $res.OutputStream.Close()
    }
  }
} finally {
  $listener.Stop()
  $listener.Close()
}
