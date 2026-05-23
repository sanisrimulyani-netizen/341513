@echo off
chcp 65001 >nul
cd /d "%~dp0"
netsh advfirewall firewall add rule name="代跑订单系统8080" dir=in action=allow protocol=TCP localport=8080
if %errorlevel% equ 0 (
  echo 已允许局域网访问 8080 端口
) else (
  echo 需要右键「以管理员身份运行」此文件
)
pause
