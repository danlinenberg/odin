param($out)
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$i = New-Object System.Drawing.Bitmap $b.Width,$b.Height
[System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size)
$i.Save($out)
Get-Process | Where-Object { $_.Name -like 'odin*' } | ForEach-Object { "$($_.Name) $($_.Id) cpu=$([math]::Round($_.CPU,1)) mem=$([math]::Round($_.WorkingSet64/1MB)) responding=$($_.Responding) title=$($_.MainWindowTitle)" }
Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "window: $($_.Name) - $($_.MainWindowTitle)" }
"claude processes: $(@(Get-Process claude -ErrorAction SilentlyContinue).Count)"
Get-Process claude -ErrorAction SilentlyContinue | ForEach-Object { "claude: $($_.Path) $($_.FileVersion)" }
