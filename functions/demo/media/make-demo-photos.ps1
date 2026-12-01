# Regenerates the demo's placeholder before/after job photos: simple illustrations of rack work
# (no real photos, logos, asset tags or people), each with a subtle "DEMO" corner mark.
# Deterministic (fixed random seed), so re-running produces the same images.
# Windows PowerShell 5.1 (System.Drawing). From the repo root:
#   powershell -ExecutionPolicy Bypass -File functions/demo/media/make-demo-photos.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$W = 1200; $H = 900
$Quality = 62
$outDir = $PSScriptRoot

function C([int]$r, [int]$g, [int]$b, [int]$a = 255) { [System.Drawing.Color]::FromArgb($a, $r, $g, $b) }
function Brush($color) { New-Object System.Drawing.SolidBrush $color }
function Pen($color, [float]$width) {
  $p = New-Object System.Drawing.Pen $color, $width
  $p.StartCap = 'Round'; $p.EndCap = 'Round'; $p.LineJoin = 'Round'
  $p
}

$CableColors = @((C 37 99 235), (C 234 179 8), (C 249 115 22), (C 147 51 234), (C 22 163 74), (C 6 182 212), (C 220 38 38))

function New-Canvas {
  $bmp = New-Object System.Drawing.Bitmap $W, $H
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.TextRenderingHint = 'AntiAliasGridFit'
  # Data hall: dark wall, raised-floor tiles.
  $wall = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.Point 0, 0), (New-Object System.Drawing.Point 0, $H), (C 30 41 59), (C 15 23 42)
  $g.FillRectangle($wall, 0, 0, $W, $H)
  $g.FillRectangle((Brush (C 51 65 85)), 0, 760, $W, 140)
  $tile = Pen (C 71 85 105) 2
  for ($x = 0; $x -le $W; $x += 150) { $g.DrawLine($tile, $x, 760, $x, $H) }
  $g.DrawLine($tile, 0, 830, $W, 830)
  # Neighbouring racks, out of focus.
  foreach ($x in @(20, 1010)) { $g.FillRectangle((Brush (C 24 32 48)), $x, 60, 170, 700) }
  @{ Bitmap = $bmp; Graphics = $g }
}

function Draw-Rack($g, [int]$x, [int]$y, [int]$w, [int]$h) {
  $g.FillRectangle((Brush (C 17 24 39)), $x, $y, $w, $h)
  $g.DrawRectangle((Pen (C 100 116 139) 6), $x, $y, $w, $h)
  $rail = Brush (C 75 85 99)
  $g.FillRectangle($rail, $x + 14, $y + 10, 18, $h - 20)
  $g.FillRectangle($rail, $x + $w - 32, $y + 10, 18, $h - 20)
  $hole = Brush (C 31 41 55)
  for ($hy = $y + 18; $hy -lt $y + $h - 20; $hy += 16) {
    $g.FillRectangle($hole, $x + 19, $hy, 8, 6)
    $g.FillRectangle($hole, $x + $w - 27, $hy, 8, 6)
  }
}

function Draw-Device($g, [int]$x, [int]$y, [int]$w, [int]$h, [int]$ports, $face, [bool]$leds = $true) {
  $g.FillRectangle((Brush $face), $x, $y, $w, $h)
  $g.DrawRectangle((Pen (C 15 23 42) 2), $x, $y, $w, $h)
  $portBrush = Brush (C 15 23 42)
  $centres = @()
  if ($ports -gt 0) {
    $step = [Math]::Floor(($w - 120) / $ports)
    for ($i = 0; $i -lt $ports; $i++) {
      $px = $x + 90 + $i * $step
      $g.FillRectangle($portBrush, $px, $y + [int]($h / 2) - 7, 16, 14)
      $centres += , @(($px + 8), ($y + [int]($h / 2)))
    }
  }
  if ($leds) {
    $g.FillEllipse((Brush (C 34 197 94)), $x + 20, $y + [int]($h / 2) - 5, 10, 10)
    $g.FillEllipse((Brush (C 59 130 246)), $x + 40, $y + [int]($h / 2) - 5, 10, 10)
  }
  , $centres
}

function Draw-DemoMark($g) {
  $font = New-Object System.Drawing.Font 'Arial', 20, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $g.FillRectangle((Brush (C 15 23 42 150)), $W - 132, $H - 52, 112, 34)
  $g.DrawString('DEMO', $font, (Brush (C 251 191 36 210)), [float]($W - 112), [float]($H - 47))
}

function Save-Jpeg($canvas, [string]$name) {
  Draw-DemoMark $canvas.Graphics
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $params = New-Object System.Drawing.Imaging.EncoderParameters 1
  $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$Quality)
  $path = Join-Path $outDir $name
  $canvas.Bitmap.Save($path, $codec, $params)
  $canvas.Graphics.Dispose(); $canvas.Bitmap.Dispose()
  '{0,-26} {1:N0} bytes' -f $name, (Get-Item $path).Length
}

$RackX = 330; $RackY = 60; $RackW = 540; $RackH = 700
$DevX = $RackX + 40; $DevW = $RackW - 80

# ── Pair 1: cable re-dress ───────────────────────────────────────────────────
foreach ($state in 'before', 'after') {
  $rand = New-Object System.Random 4821
  $c = New-Canvas; $g = $c.Graphics
  Draw-Rack $g $RackX $RackY $RackW $RackH
  $ports = @()
  for ($i = 0; $i -lt 6; $i++) { $ports += Draw-Device $g $DevX ($RackY + 40 + $i * 100) $DevW 44 12 (C 55 65 81) }
  if ($state -eq 'before') {
    # Every other port, so the tangle reads clearly and the JPEG stays small.
    for ($pi = 0; $pi -lt $ports.Count; $pi += 2) {
      $p = $ports[$pi]
      $pen = Pen $CableColors[$rand.Next($CableColors.Count)] 5
      $ex = $RackX + $rand.Next(-60, $RackW + 60); $ey = $RackY + $rand.Next(80, $RackH + 40)
      $g.DrawBezier($pen, [float]$p[0], [float]$p[1], [float]($p[0] + $rand.Next(-220, 220)), [float]($p[1] + $rand.Next(40, 260)),
        [float]($ex + $rand.Next(-200, 200)), [float]($ey - $rand.Next(0, 220)), [float]$ex, [float]$ey)
    }
  } else {
    $manager = Brush (C 31 41 55)
    $g.FillRectangle($manager, $RackX + $RackW - 70, $RackY + 20, 46, $RackH - 40)
    $i = 0
    foreach ($p in $ports) {
      $pen = Pen $CableColors[[int][Math]::Floor($i / 12) % $CableColors.Count] 4
      $tx = $RackX + $RackW - 60 + ($i % 12) * 2
      $g.DrawBezier($pen, [float]$p[0], [float]$p[1], [float]$p[0], [float]($p[1] + 22), [float]($tx - 40), [float]($p[1] + 26), [float]$tx, [float]($p[1] + 30))
      $i++
    }
    $velcro = Brush (C 239 68 68)
    for ($vy = $RackY + 80; $vy -lt $RackY + $RackH - 40; $vy += 100) { $g.FillRectangle($velcro, $RackX + $RackW - 72, $vy, 50, 8) }
  }
  Save-Jpeg $c "rack-cabling-$state.jpg"
}

# ── Pair 2: server install ───────────────────────────────────────────────────
foreach ($state in 'before', 'after') {
  $c = New-Canvas; $g = $c.Graphics
  Draw-Rack $g $RackX $RackY $RackW $RackH
  Draw-Device $g $DevX ($RackY + 30) $DevW 40 16 (C 55 65 81) | Out-Null
  if ($state -eq 'before') {
    # Empty rack units with cage nuts and rails waiting; boxed server on the floor.
    $nut = Brush (C 148 163 184)
    for ($ny = $RackY + 120; $ny -lt $RackY + 520; $ny += 40) { $g.FillRectangle($nut, $RackX + 20, $ny, 8, 8); $g.FillRectangle($nut, $RackX + $RackW - 28, $ny, 8, 8) }
    $g.FillRectangle((Brush (C 120 90 60)), 880, 640, 260, 150)
    $g.DrawRectangle((Pen (C 80 60 40) 3), 880, 640, 260, 150)
    $g.FillRectangle((Brush (C 200 200 200)), 940, 690, 140, 40)
  } else {
    for ($i = 0; $i -lt 4; $i++) {
      $sy = $RackY + 110 + $i * 104
      Draw-Device $g $DevX $sy $DevW 88 0 (C 71 85 105) | Out-Null
      $bezel = Brush (C 51 65 85)
      for ($b = 0; $b -lt 10; $b++) { $g.FillRectangle($bezel, $DevX + 80 + $b * 34, $sy + 14, 26, 60) }
      $g.FillEllipse((Brush (C 34 197 94)), $DevX + $DevW - 30, $sy + 38, 12, 12)
    }
  }
  Save-Jpeg $c "server-install-$state.jpg"
}

# ── Pair 3: patch panel ──────────────────────────────────────────────────────
foreach ($state in 'before', 'after') {
  $rand = New-Object System.Random 7719
  $c = New-Canvas; $g = $c.Graphics
  Draw-Rack $g $RackX $RackY $RackW $RackH
  $panel = Draw-Device $g $DevX ($RackY + 140) $DevW 60 20 (C 203 213 225) $false
  $switch = Draw-Device $g $DevX ($RackY + 330) $DevW 60 20 (C 55 65 81)
  $font = New-Object System.Drawing.Font 'Arial', 9, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $labelFormat = New-Object System.Drawing.StringFormat
  $labelFormat.Alignment = 'Center'
  for ($i = 0; $i -lt 20; $i++) {
    $a = $panel[$i]; $b = $switch[$i]
    if ($state -eq 'before') {
      $pen = Pen $CableColors[$rand.Next($CableColors.Count)] 5
      $b = $switch[$rand.Next(20)]
      $g.DrawBezier($pen, [float]$a[0], [float]$a[1], [float]($a[0] + $rand.Next(-260, 260)), [float]($a[1] + $rand.Next(160, 420)),
        [float]($b[0] + $rand.Next(-260, 260)), [float]($b[1] + $rand.Next(120, 380)), [float]$b[0], [float]$b[1])
    } else {
      $pen = Pen $CableColors[[int][Math]::Floor($i / 5) % $CableColors.Count] 4
      $g.DrawBezier($pen, [float]$a[0], [float]$a[1], [float]$a[0], [float]($a[1] + 60), [float]$b[0], [float]($b[1] - 60), [float]$b[0], [float]$b[1])
      $g.DrawString(('{0}' -f ($i + 1)), $font, (Brush (C 15 23 42)), [float]$a[0], [float]($a[1] - 24), $labelFormat)
    }
  }
  Save-Jpeg $c "patch-panel-$state.jpg"
}
