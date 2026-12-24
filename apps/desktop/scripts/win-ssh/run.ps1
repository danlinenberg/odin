$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$here = $PSScriptRoot; $tmp = $env:RUNNER_TEMP
$node = (Get-Command node).Source
# A plain Windows environment, not Git Bash's.
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
Remove-Item Env:HOME -ErrorAction SilentlyContinue
(Get-CimInstance Win32_OperatingSystem).Caption
git --version
"winget: $(winget --version)"
winget show Git.Git --accept-source-agreements | Select-Object -First 5
Invoke-WebRequest https://github.com/danlinenberg/odin/releases/latest/download/Odin-Setup-x64.exe -OutFile $tmp\Odin-Setup.exe
"signature: $((Get-AuthenticodeSignature $tmp\Odin-Setup.exe).Status)"
Start-Process $tmp\Odin-Setup.exe -ArgumentList '/S' -Wait
$exe = Get-ChildItem "$env:LOCALAPPDATA\Programs","$env:ProgramFiles" -Recurse -Filter Odin.exe -ErrorAction SilentlyContinue | Select-Object -First 1
"installed: $($exe.FullName) $($exe.VersionInfo.ProductVersion)"
$env:ODIN_EXE = $exe.FullName
Invoke-WebRequest https://cloud-images.ubuntu.com/wsl/releases/24.04/current/ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz -OutFile $tmp\u.tar.gz
wsl --import tz C:\tz $tmp\u.tar.gz --version 1
[IO.File]::WriteAllText('C:\tz-server.sh', ((Get-Content -Raw $here\server.sh) -replace "`r",""))
wsl -d tz -u root bash /mnt/c/tz-server.sh
Start-Process wsl -ArgumentList '-d','tz','-u','root','/usr/sbin/sshd','-D','-p','2222' -WindowStyle Hidden
Start-Sleep 5
"sshd up: $((Test-NetConnection 127.0.0.1 -Port 2222).TcpTestSucceeded)"
& $node $here\drive.mjs
$code = $LASTEXITCODE
"--- on the machine"
wsl -d tz -u tester bash -lc 'ls -la ~ ~/.ssh ~/.local/bin 2>&1; wc -l ~/.ssh/authorized_keys; ~/.local/bin/claude --version; ~/.local/bin/gh --version; pgrep -c -f odin'
wsl --terminate tz
Get-Process | Where-Object { $_.Name -like "odin*" } | Stop-Process -Force
exit $code
