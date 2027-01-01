@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
echo Profile IP 1.2.0  ^|  当前 Windows 用户
echo 将在本文件夹编译转接程序，并注册 Chrome 本地通信组件。
echo 不需要管理员权限，不修改系统网络设置。请保留整个文件夹。
echo.
call "%~dp0Verify.cmd" --quiet
if errorlevel 1 goto failed
call "%~dp0bridge\Build.cmd"
if errorlevel 1 goto failed
"%~dp0bridge\SoloBridge.exe" --register
if errorlevel 1 goto failed
echo.
echo [完成] 请在需要代理的 Chrome 个人资料中打开 chrome://extensions
echo 开启开发者模式，选择「加载已解压的扩展程序」，选中下方目录
echo "%~dp0extension"
echo.
popd
pause
exit /b 0
:failed
echo [失败] 请检查是否已解压到可写目录，或已有其他位置的安装。
echo 如果正在更新，请先在所有资料中关闭 Profile IP 代理。
popd
pause
exit /b 1
