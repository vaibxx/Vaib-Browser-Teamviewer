#!/bin/bash
# Exit on error
set -e

echo "Starting Xvfb on display :99..."
Xvfb :99 -screen 0 1280x800x24 -ac +extension GLX +render -noreset &
export DISPLAY=:99

# Wait for Xvfb to start
sleep 2

echo "Starting x11vnc on port 5900..."
x11vnc -display :99 -forever -shared -nopw -rfbport 5900 -listen 0.0.0.0 &

# Wait for VNC to start
sleep 1

echo "Starting websockify on port 6080..."
# Start websockify proxying port 6080 to localhost:5900, and serving noVNC static web files
websockify --web /usr/share/novnc 6080 localhost:5900 &

# Wait for websockify to start
sleep 1

echo "Starting socat TCP proxy on port 9222 -> 127.0.0.1:9223..."
socat TCP-LISTEN:9222,fork,reuseaddr TCP:127.0.0.1:9223 &

echo "Launching Chromium browser..."
node launch.js
