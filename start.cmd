@echo off
cd /d "%~dp0"
start "" http://localhost:5847
node serve.mjs
