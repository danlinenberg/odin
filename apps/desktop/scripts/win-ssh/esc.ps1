Add-Type -AssemblyName System.Windows.Forms
(New-Object -ComObject WScript.Shell).AppActivate("Odin") | Out-Null
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait("{ESC}")
