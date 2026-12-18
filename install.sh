#!/bin/bash
# One-time install on Mac / Linux / Android: creates a private Python environment in .venv, installs the
# libraries, then downloads your own data and runs the backtest (10-20 minutes). Nothing is sent anywhere.
set -e
cd "$(dirname "$0")"
PY=$(command -v python3 || true)
if [ -z "$PY" ]; then echo "Python 3.10+ is needed: https://www.python.org/downloads/"; exit 1; fi
"$PY" -c 'import sys; assert sys.version_info >= (3, 10), "Python 3.10 or newer is needed"'

# Android phones (Termux) get no prebuilt numpy/pandas wheels from PyPI, so pip falls back to compiling them
# from source and can hang for hours. Use the ready-made Termux packages instead and let the venv see them.
ANDROID=0
if command -v pkg >/dev/null 2>&1 && [ -n "$PREFIX" ] && [ "$(uname -o 2>/dev/null)" = "Android" ]; then
  ANDROID=1
fi

if [ "$ANDROID" = 1 ]; then
  echo "Android (Termux) found: using the ready-made numpy and pandas packages."
  if ! pkg install -y python-numpy python-pandas; then
    echo "Could not install numpy and pandas. Run:  pkg update && pkg install python-numpy python-pandas"
    exit 1
  fi
  # The venv must be allowed to see those packages, otherwise pip tries to build its own copies.
  if [ -f .venv/pyvenv.cfg ] && ! grep -q 'include-system-site-packages = true' .venv/pyvenv.cfg; then
    rm -rf .venv
  fi
  [ -x .venv/bin/python ] || "$PY" -m venv --system-site-packages .venv
else
  [ -x .venv/bin/python ] || "$PY" -m venv .venv
fi

[ -x .venv/bin/python ] || { echo "Could not create .venv. Install python3-venv and try again."; exit 1; }
.venv/bin/pip install -q --upgrade pip
# On Android numpy and pandas are already there, so this only downloads what is still missing.
.venv/bin/pip install -q --timeout 30 --retries 2 -r requirements.txt
mkdir -p data
.venv/bin/python -m lab.setup
echo
echo "Installed. Start it any time with:  ./run.sh"
