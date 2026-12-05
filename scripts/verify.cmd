@echo off
rem Windows entrypoint for scripts/verify.sh.
rem Usage: scripts\verify.cmd [--build]
setlocal enableextensions

set "ROOT=%~dp0.."
set "BASH_EXE=%CODEBUFF_GIT_BASH_PATH%"

if not "%BASH_EXE%"=="" goto :run

for %%P in (
  "%ProgramFiles%\Git\bin\bash.exe"
  "%ProgramFiles(x86)%\Git\bin\bash.exe"
  "%LOCALAPPDATA%\Programs\Git\bin\bash.exe"
  "%USERPROFILE%\scoop\apps\git\current\bin\bash.exe"
) do (
  if exist %%P set "BASH_EXE=%%~P"
)

if "%BASH_EXE%"=="" (
  echo verify: Git Bash was not found.
  echo Install it with:  winget install --id Git.Git -e --source winget
  echo Or set CODEBUFF_GIT_BASH_PATH to your bash.exe and try again.
  exit /b 1
)

:run
"%BASH_EXE%" "%ROOT%\scripts\verify.sh" %*
exit /b %ERRORLEVEL%
