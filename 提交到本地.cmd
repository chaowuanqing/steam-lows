@echo off
setlocal
title 提交到本地 git 仓库
cd /d "%~dp0"

if exist "%~dp0tools\mingit\cmd" set "PATH=%~dp0tools\mingit\cmd;%PATH%"

where git >nul 2>nul
if errorlevel 1 (
  echo [x] 找不到 git，也没找到自带的便携版。
  echo     正常应该有 tools\mingit\cmd\git.exe
  echo.
  pause
  exit /b 1
)

echo 使用 git：
git --version
echo.

if not exist ".git" (
  echo 初始化仓库...
  git init -q
) else (
  echo 仓库已存在，继续提交。
)

git config user.name >nul 2>nul
if errorlevel 1 git config user.name "SteamLows"
git config user.email >nul 2>nul
if errorlevel 1 git config user.email "steamlows@local"

echo.
echo 暂存文件...
git add -A

echo.
echo 提交...
git commit -m "Steam 史低雷达" >nul 2>nul
if errorlevel 1 (
  echo   ^(没有新改动，或已经提交过^)
) else (
  echo   提交成功
)

echo.
echo 最近提交：
git log --oneline -n 3
echo.
echo ========================================
echo  下一步：双击「推送到GitHub.cmd」
echo ========================================
pause