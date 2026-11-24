@echo off
setlocal
set "client=%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe"
if not exist "%client%" (
    echo Antigravity.exe was not found at "%client%".
    pause
    exit /b 1
)
set "HTTP_PROXY=http://127.0.0.1:17899"
set "HTTPS_PROXY=%HTTP_PROXY%"
set "ALL_PROXY=%HTTP_PROXY%"
set "NO_PROXY=localhost,127.0.0.1,127.0.0.0/8,::1"
start "" "%client%" --proxy-server="%HTTPS_PROXY%" --disable-quic %*
