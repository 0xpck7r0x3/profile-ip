@echo off
setlocal
chcp 65001 >nul
echo 请先在每个 Chrome 个人资料中关闭 Profile IP、清除配置并移除扩展。
echo 本操作将取消当前用户的 Profile IP 转接程序注册，所有资料将无法再调用它。
choice /C YN /N /M "确定继续？[Y/N] "
if errorlevel 2 exit /b 0
if not exist "%~dp0bridge\SoloBridge.exe" call "%~dp0bridge\Build.cmd"
if not exist "%~dp0bridge\SoloBridge.exe" goto failed
"%~dp0bridge\SoloBridge.exe" --unregister
if errorlevel 1 goto failed
echo [完成] 可自行删除这个文件夹。
pause
exit /b 0
:failed
echo [失败] 请在原安装目录操作，并检查上方提示。
pause
exit /b 1
