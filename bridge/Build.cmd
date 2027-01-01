@echo off
setlocal
set "CSC=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo .NET Framework compiler missing.
  exit /b 1
)
"%CSC%" /nologo /optimize+ /platform:anycpu /target:exe /codepage:65001 /out:"%~dp0SoloBridge.exe" /r:System.Security.dll /r:System.Web.Extensions.dll "%~dp0Program.cs" "%~dp0Relay.cs"
exit /b %errorlevel%
