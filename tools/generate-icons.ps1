# Vygeneruje ikony rozšírenia (icons/icon16.png … icon128.png) pomocou System.Drawing.
# Spustenie: powershell -ExecutionPolicy Bypass -File tools/generate-icons.ps1
Add-Type -AssemblyName System.Drawing

$outDir = Join-Path $PSScriptRoot '..\icons'
New-Item -ItemType Directory -Force $outDir | Out-Null

function New-Icon([int]$size) {
    # Kreslí sa vo väčšom rozlíšení a potom zmenší – hrany sú hladšie.
    $S = 512
    $big = New-Object System.Drawing.Bitmap $S, $S
    $g = [System.Drawing.Graphics]::FromImage($big)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)

    # Pozadie: zaoblený štvorec s modrým prechodom.
    $radius = $S * 0.22
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $radius * 2
    $path.AddArc(0, 0, $d, $d, 180, 90)
    $path.AddArc($S - $d, 0, $d, $d, 270, 90)
    $path.AddArc($S - $d, $S - $d, $d, $d, 0, 90)
    $path.AddArc(0, $S - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    $rect = New-Object System.Drawing.Rectangle 0, 0, $S, $S
    $top = [System.Drawing.Color]::FromArgb(255, 56, 139, 253)
    $bottom = [System.Drawing.Color]::FromArgb(255, 13, 76, 196)
    $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, $top, $bottom, 90
    $g.FillPath($bg, $path)

    # Kruhová šípka „obnoviť“.
    $c = $S / 2
    $r = $S * 0.25
    $stroke = $S * 0.105
    $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), $stroke
    $pen.StartCap = 'Round'
    $startDeg = 335
    $sweepDeg = 280
    $g.DrawArc($pen, [single]($c - $r), [single]($c - $r), [single](2 * $r), [single](2 * $r), $startDeg, $sweepDeg)

    # Hrot šípky na konci oblúka, v smere pohybu (v smere hodinových ručičiek).
    $end = ($startDeg + $sweepDeg) * [Math]::PI / 180
    $ex = $c + $r * [Math]::Cos($end)
    $ey = $c + $r * [Math]::Sin($end)
    $tx = -[Math]::Sin($end); $ty = [Math]::Cos($end)   # dotyčnica
    $nx = [Math]::Cos($end);  $ny = [Math]::Sin($end)   # normála (radiálne)
    $len = $S * 0.17
    $half = $S * 0.135
    $pts = @(
        (New-Object System.Drawing.PointF ([single]($ex + $tx * $len)), ([single]($ey + $ty * $len))),
        (New-Object System.Drawing.PointF ([single]($ex + $nx * $half)), ([single]($ey + $ny * $half))),
        (New-Object System.Drawing.PointF ([single]($ex - $nx * $half)), ([single]($ey - $ny * $half)))
    )
    $g.FillPolygon([System.Drawing.Brushes]::White, $pts)

    # Zmenšenie na cieľovú veľkosť.
    $small = New-Object System.Drawing.Bitmap $size, $size
    $gs = [System.Drawing.Graphics]::FromImage($small)
    $gs.InterpolationMode = 'HighQualityBicubic'
    $gs.PixelOffsetMode = 'HighQuality'
    $gs.SmoothingMode = 'AntiAlias'
    $gs.DrawImage($big, 0, 0, $size, $size)

    $file = Join-Path $outDir "icon$size.png"
    $small.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
    $gs.Dispose(); $small.Dispose(); $g.Dispose(); $big.Dispose()
    Write-Host "Vytvorené: $file"
}

foreach ($size in 16, 32, 48, 128) { New-Icon $size }
