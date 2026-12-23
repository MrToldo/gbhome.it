@echo off
cd /d "%~dp0"
start "" http://localhost:8787/
node --env-file-if-exists=rete.local.env locale\server.mjs
pause
