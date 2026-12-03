@echo off
setlocal
title 清理仓库里的 tools 文件夹
cd /d "%~dp0"

set "NODE="
where node >nul 2>nul && set "NODE=node"
if not defined NODE if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE (
  echo [x] 找不到 Node.js
  pause
  exit /b 1
)

echo 这个会删掉仓库里的 tools/ 目录（便携版 Git，90MB，本来就不该传）
echo.
set /p REPO=仓库（用户名/仓库名）：
set /p TOKEN=token：
echo.
"%NODE%" scripts\push-github.mjs --repo "%REPO%" --token "%TOKEN%" --prune tools --prune-only
echo.
pause