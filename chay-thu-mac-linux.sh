#!/bin/sh
cd "$(dirname "$0")"
if command -v node >/dev/null 2>&1; then exec node server.mjs; fi
if command -v python3 >/dev/null 2>&1; then
  (sleep 1.5; (command -v open >/dev/null && open http://localhost:8765/) || xdg-open http://localhost:8765/ >/dev/null 2>&1) &
  echo "Hand Physics Lab: http://localhost:8765/ (Ctrl+C de tat)"
  exec python3 -m http.server 8765 --bind 127.0.0.1
fi
echo "Can Node.js hoac Python 3 de chay may chu cuc bo."
exit 1
