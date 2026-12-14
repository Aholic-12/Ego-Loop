param([string]$Path = "evidence/frames/screen-live.png")
# Capture the current desktop to PNG with .NET. Real pixels, no synthesis.
# Some PowerShell hosts lack System.Windows.Forms, so use Win32 metrics instead.
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class EgoScreen {
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
}
"@

$dir = Split-Path -Parent $Path
if (-not $dir) { $dir = "." }
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$out = Join-Path (Resolve-Path -LiteralPath $dir).Path (Split-Path -Leaf $Path)

$x = [EgoScreen]::GetSystemMetrics(76)
$y = [EgoScreen]::GetSystemMetrics(77)
$w = [EgoScreen]::GetSystemMetrics(78)
$h = [EgoScreen]::GetSystemMetrics(79)
if ($w -le 0 -or $h -le 0) { throw "Cannot read screen size: $w x $h" }

$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($x, $y, 0, 0, $bmp.Size)
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("captured {0}x{1} -> {2}" -f $w, $h, $out)
