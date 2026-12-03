@echo off
setlocal
title 生成全套图标
cd /d "%~dp0"

set "PY="
where python >nul 2>nul && set "PY=python"
if not defined PY if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe" set "PY=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
if not defined PY (
  echo [x] 找不到 Python
  pause
  exit /b 1
)

if not exist "设计稿.png" if not exist "设计稿.jpg" if not exist "icon.png" (
  echo 先把你设计的图放到本文件夹，命名成「设计稿.png」^（正方形，1024x1024 或更大^）
  echo.
  pause
  exit /b 1
)

"%PY%" scripts\replace-icons.py
echo.
pause