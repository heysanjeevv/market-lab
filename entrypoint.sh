#!/bin/sh
set -e

# Ensure data directory exists on the mounted volume
mkdir -p /app/data

# Start cron daemon in the background
cron

# Start the web dashboard as the foreground process
exec python -u app.py
