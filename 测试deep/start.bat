@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动代跑订单系统...
"e:\cursor\resources\app\resources\helpers\node.exe" server.js
pause
