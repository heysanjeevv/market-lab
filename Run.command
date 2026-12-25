#!/bin/bash
cd "$(dirname "$0")"
./run.sh || {
  echo
  read -r -p "Market Lab stopped with an error. Press Enter to close..."
}
