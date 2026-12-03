@echo off
setlocal
title 推送到 GitHub（免 git，走 API）
cd /d "%~dp0"

set "NODE="
where node >nul 2>nul && set "NODE=node"
if not defined NODE if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE if exist "C:\Program Files\nodejs\node.exe" set "NODE=C:\Program Files\nodejs\node.exe"
if not defined NODE (
  echo [x] 找不到 Node.js
  pause
  exit /b 1
)

echo ==========================================
echo  token 要有 repo 和 workflow 两项权限
echo  仓库没建也没关系，脚本会自动帮你建
echo ==========================================
echo.
set /p REPO=仓库（用户名/仓库名，如 chaowu/steam-lows）：
if "%REPO%"=="" (
  echo 没填，退出。
  pause
  exit /b 1
)
echo.
set /p TOKEN=粘贴 token 后回车（屏幕上看得见，别录屏）：
if "%TOKEN%"=="" (
  echo 没填 token，退出。
  pause
  exit /b 1
)

echo.
"%NODE%" scripts\push-github.mjs --repo "%REPO%" --token "%TOKEN%"
echo.
echo ==========================================
echo  传完去网页：
echo   1. Settings - Pages - Source 选 GitHub Actions
echo   2. Actions - 更新史低数据并发布 - Run workflow
echo ==========================================
pause