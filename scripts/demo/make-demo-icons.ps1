# Regenerates the demo build's icons from the production icon: same artwork with an amber
# "DEMO" band, so an installed or bookmarked demo can't be mistaken for the real app.
# Windows PowerShell 5.1 (System.Drawing). Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File scripts/demo/make-demo-icons.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$source = Join-Path $root 'public\icons\icon-512.png'
$outDir = Join-Path $root 'src\demo\assets'
New-Item -ItemType Directory -Force $outDir | Out-Null

function New-DemoIcon([int]$size, [string]$path) {
  $src = [System.Drawing.Image]::FromFile($source)
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.SmoothingMode = 'AntiAlias'
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $g.DrawImage($src, 0, 0, $size, $size)

    $bandHeight = [int][Math]::Round($size * 0.3)
    $bandTop = $size - $bandHeight
    $amber = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 251, 191, 36))
    $ink = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 15, 23, 42))
    $g.FillRectangle($amber, 0, $bandTop, $size, $bandHeight)
    $stripe = [Math]::Max(2, [int]($size * 0.03))
    $g.FillRectangle($ink, 0, $bandTop, $size, $stripe)

    $font = New-Object System.Drawing.Font 'Arial', ([float]($bandHeight * 0.62)), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
    $format = New-Object System.Drawing.StringFormat
    $format.Alignment = 'Center'
    $format.LineAlignment = 'Center'
    $rect = New-Object System.Drawing.RectangleF 0, ($bandTop + $stripe / 2), $size, $bandHeight
    $g.DrawString('DEMO', $font, $ink, $rect, $format)
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $g.Dispose(); $bmp.Dispose(); $src.Dispose()
  }
  '{0}  {1}x{1}  {2:N0} bytes' -f (Split-Path $path -Leaf), $size, (Get-Item $path).Length
}

New-DemoIcon 512 (Join-Path $outDir 'demo-icon-512.png')
New-DemoIcon 192 (Join-Path $outDir 'demo-icon-192.png')
New-DemoIcon 64 (Join-Path $outDir 'demo-favicon.png')
