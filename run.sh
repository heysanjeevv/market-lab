#!/bin/bash
# Starts the dashboard at http://localhost:8810 (and opens it). If it is already running, just opens it.
cd "$(dirname "$0")"
URL=http://localhost:8810
opener=$(command -v open || command -v xdg-open || echo true)

if curl -s -m 2 -o /dev/null "$URL/api/status"; then
  echo "Already running: $URL"
  "$opener" "$URL"
  exit 0
fi

if [ ! -x .venv/bin/python ]; then
  echo
  echo "Market Lab is not installed yet."
  echo "Run ./install.sh first (or double-click Install.command)."
  echo
  exit 1
fi

# Open browser once the server actually responds (up to ~30 seconds)
(
  for _ in $(seq 1 30); do
    if curl -s -m 1 -o /dev/null "$URL/api/status"; then
      "$opener" "$URL"
      exit 0
    fi
    sleep 1
  done
  "$opener" "$URL"
) >/dev/null 2>&1 &

echo "Starting Market Lab at $URL (press Ctrl+C to stop)..."
exec .venv/bin/python -u app.py
