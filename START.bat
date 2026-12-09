@echo off
rem ASCII Knight: serves this folder and opens the page.
cd /d "%~dp0"
start "" http://127.0.0.1:8930/
python -m http.server 8930 --bind 127.0.0.1
