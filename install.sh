#!/bin/bash
# One-time install on Mac / Linux: creates a private Python environment in .venv, installs the libraries,
# then downloads your own data and runs the backtest (10-20 minutes). Nothing is sent anywhere.
set -e
cd "$(dirname "$0")"

if [ ! -f "requirements.txt" ] || [ ! -f "lab/setup.py" ]; then
  echo "This folder looks incomplete. Please extract the full ZIP first."
  exit 1
fi

# Find Python 3.10+ (macOS default /usr/bin/python3 is often 3.9, so check Homebrew & python.org too)
PY=""
CANDIDATES=(
  "$(command -v python3.13 2>/dev/null || true)"
  "$(command -v python3.12 2>/dev/null || true)"
  "$(command -v python3.11 2>/dev/null || true)"
  "$(command -v python3.10 2>/dev/null || true)"
  "/opt/homebrew/bin/python3.13"
  "/opt/homebrew/bin/python3.12"
  "/opt/homebrew/bin/python3.11"
  "/opt/homebrew/bin/python3.10"
  "/opt/homebrew/bin/python3"
  "/usr/local/bin/python3.13"
  "/usr/local/bin/python3.12"
  "/usr/local/bin/python3.11"
  "/usr/local/bin/python3.10"
  "/usr/local/bin/python3"
  "$(command -v python3 2>/dev/null || true)"
)

for cand in "${CANDIDATES[@]}"; do
  if [ -n "$cand" ] && [ -x "$cand" ]; then
    if "$cand" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null; then
      PY="$cand"
      break
    fi
  fi
done

if [ -z "$PY" ]; then
  echo
  echo "Python 3.10 or newer was not found."
  if command -v brew >/dev/null 2>&1; then
    echo "Install it with Homebrew by running:"
    echo "  brew install python@3.12"
  else
    echo "Download it free from: https://www.python.org/downloads/"
  fi
  exit 1
fi

echo "Using: $PY ($("$PY" --version))"
echo

echo "[1/4] Creating private Python environment (.venv)..."
if [ -x ".venv/bin/python" ]; then
  if ! .venv/bin/python -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null; then
    echo "Existing .venv is broken or older than Python 3.10. Recreating..."
    rm -rf .venv
  fi
fi
if [ ! -x ".venv/bin/python" ]; then
  "$PY" -m venv .venv
fi

echo "[2/4] Installing libraries (numpy, pandas, tzdata, websocket-client)..."
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q -r requirements.txt

echo "[3/4] Downloading price history and running the backtest (10-20 min)..."
mkdir -p data
.venv/bin/python -m lab.setup

echo
echo "[4/4] Installed! Start it any time with:  ./run.sh  (or double-click Run.command)"
