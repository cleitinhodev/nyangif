@echo off
rem Inicia o script Python repassando os argumentos do NyanGIF. Codigo 3 = dependencia ausente.
rem Starts the Python script with NyanGIF arguments. Exit code 3 = missing dependency.
setlocal
where py >nul 2>nul
if %ERRORLEVEL%==0 (
  py -3 "%~dp0nearest.py" %*
  exit /b %ERRORLEVEL%
)
where python >nul 2>nul
if %ERRORLEVEL%==0 (
  python "%~dp0nearest.py" %*
  exit /b %ERRORLEVEL%
)
echo ERROR Python 3 nao encontrado / Python 3 not found (https://www.python.org/downloads/)
exit /b 3
