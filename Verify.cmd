@echo off
setlocal
pushd "%~dp0" || exit /b 1
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; try { $rows=@(Get-Content -LiteralPath 'SHA256SUMS' -Encoding UTF8); if($rows.Count -lt 15){throw 'Incomplete manifest'}; foreach($row in $rows){ if($row -notmatch '^([0-9a-f]{64})  ([^:]+)$'){throw 'Invalid manifest'}; $file=$Matches[2]; $expected=$Matches[1]; if($file.Contains('..') -or [IO.Path]::IsPathRooted($file)){throw 'Invalid path'}; if([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes((Join-Path $pwd.Path $file)))).Replace('-','') -ne $expected){throw ('Mismatch: '+$file)} }; Write-Host 'SHA-256 OK' $rows.Count 'files'; exit 0 } catch { Write-Host 'Verification failed:' $_; exit 1 }"
set "result=%errorlevel%"
popd
if not "%~1"=="--quiet" pause
exit /b %result%
