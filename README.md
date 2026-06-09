# Docker-Based Remote Browser Platform

A production-quality, full-stack monorepo application that allows users to launch, view, and remotely control a Chromium browser running inside an isolated Docker container through a modern web interface.

This application functions as an ephemeral browser platform (similar to Browserless or TeamViewer) utilizing:
- **Frontend**: React + TypeScript + Vite + Socket.IO Client + `@novnc/novnc` (view-only screen stream).
- **Backend**: Node.js + Express + Socket.IO + Dockerode (Docker SDK) + Playwright Client.
- **Docker Container Sandbox**: Xvfb + x11vnc + websockify + Playwright headful Chromium.

---

## Architectural Workflow

```mermaid
sequenceDiagram
    autonumber
    actor User as Client Browser
    participant FE as React Frontend
    participant BE as Express Backend
    participant Docker as Docker Daemon
    participant Box as Browser Container
    
    User->>FE: Click "Start Browser"
    FE->>BE: POST /browser/start
    BE->>Docker: Spawn "remote-browser-image" container
    Docker->>Box: Start (Xvfb -> VNC -> websockify -> Chromium)
    BE->>BE: Wait for CDP on Container port 9222
    BE->>Box: Connect Playwright (connectOverCDP)
    BE-->>FE: Return Session ID & dynamic VNC Port
    FE->>Box: Connect VNC Stream (ws://localhost:vncPort) via noVNC
    FE->>BE: Connect Socket.IO & join session room
    
    rect rgb(20, 25, 40)
        note over User, Box: Remote Interaction Loop
        User->>FE: Mouse click / Keyboard Keystroke / Scroll
        FE->>BE: Emit "control" event via Socket.IO
        BE->>Box: Execute action via Playwright (page.mouse.click, etc.)
        Box->>Box: Chromium processes interaction on Xvfb (:99)
        Box->>FE: VNC Screen updates streamed back to noVNC Canvas
    end
    
    User->>FE: Click "Stop Browser" (or disconnect/idle 10m)
    FE->>BE: POST /browser/stop
    BE->>Box: Close Playwright & Stop/Remove Container
    BE-->>FE: Clean up state
```

---

## Features

- **Isolated Docker Container Sandbox**: Every browser session spawns a private, lightweight container running Xvfb (Virtual Framebuffer Display), preventing cross-session data leaks.
- **Low-Latency Screen Streaming**: Utilizes `x11vnc` and `websockify` to serve a high-performance VNC stream directly to the React canvas using `@novnc/novnc`.
- **Playwright-Driven Interaction**: Captures clicks, text typing, special keys, and scroll wheels on the frontend viewport and routes them to the Playwright API on the backend.
- **Dynamic Port Allocation**: Multi-tenant support by dynamically mapping host ports to prevent ports collision.
- **Graceful Lifecycle Management**: Auto-cleans up containers when the user ends the session, disconnects for more than 30 seconds, or remains idle for over 10 minutes.

---

## Folder Structure

```
project/
├── docker/                 # Files for building the browser sandbox image
│   ├── Dockerfile          # Builds Playwright + VNC + Xvfb setup
│   ├── start.sh            # Runs display buffers, VNC, websockify, and launch script
│   ├── launch.js           # Playwright script that spins up headful Chromium
│   └── package.json
├── backend/                # Express, Socket.IO, Dockerode server
│   ├── Dockerfile          # Builds Node server
│   ├── src/
│   │   ├── index.ts        # Routes and socket connection handling
│   │   └── sessionManager.ts # Container lifecycle, Playwright CDP connector
│   ├── package.json
│   └── tsconfig.json
├── frontend/               # Vite React dashboard
│   ├── Dockerfile          # Builds static bundle and hosts on Nginx
│   ├── src/
│   │   ├── components/
│   │   │   └── BrowserViewport.tsx # Renders VNC canvas and handles client-side events
│   │   ├── App.tsx         # Dashboard layout, state machine, sidebar
│   │   ├── index.css       # Premium Glassmorphism styling
│   │   ├── main.tsx
│   │   └── novnc.d.ts      # TypeScript declarations for noVNC
│   ├── package.json
│   ├── vite.config.ts
│   └── index.html
├── docker-compose.yml      # Orchestrates the whole platform
└── README.md
```

---

## Getting Started

### Prerequisites

Ensure you have the following installed on your machine:
- **Docker Desktop**: [Download here](https://www.docker.com/products/docker-desktop/) (ensure it is running).
- **Node.js** (v18+) & **npm** (only if running services locally outside Docker).

### Deployment via Docker Compose

In the root directory of the project, run:

```bash
docker-compose up --build
```

This single command will:
1. Compile and register the `remote-browser-image:latest` containing Chromium, Xvfb, and VNC.
2. Spin up the backend Express API (accessible at `http://localhost:3000`).
3. Compile the React frontend and serve it via Nginx at `http://localhost:5173`.

Once started, open your web browser and navigate to **`http://localhost:5173`**.

---

## API Endpoints

### 1. Start Browser Container
- **URL**: `/browser/start`
- **Method**: `POST`
- **Response**:
  ```json
  {
    "success": true,
    "sessionId": "abc-123-xyz",
    "vncPort": 32768,
    "cdpPort": 32769,
    "status": "running"
  }
  ```

### 2. Stop Browser Container
- **URL**: `/browser/stop`
- **Method**: `POST`
- **Body**:
  ```json
  {
    "sessionId": "abc-123-xyz"
  }
  ```
- **Response**:
  ```json
  {
    "success": true,
    "message": "Session abc-123-xyz terminated."
  }
  ```

### 3. Fetch Fleet Status
- **URL**: `/browser/status`
- **Method**: `GET`
- **Response**:
  ```json
  {
    "success": true,
    "count": 1,
    "sessions": [
      {
        "sessionId": "abc-123-xyz",
        "containerId": "d3b07384d113",
        "vncPort": 32768,
        "cdpPort": 32769,
        "createdAt": "2026-06-09T10:00:00.000Z",
        "lastActive": "2026-06-09T10:05:00.000Z",
        "status": "running"
      }
    ]
  }
  ```

---

## Session Cleanup & Resource Control

1. **Explicit Stop**: Clicking "Stop Browser" terminates the Playwright connection and destroys the container instantly.
2. **Tab Refresh / Connection Interruption**: If the user loses network connection or refreshes their browser tab, a **30-second grace timer** begins. If they reconnect within 30 seconds, their browser session is fully restored. Otherwise, it is deleted.
3. **Inactivity Timeout**: If no input is received from a session for **10 minutes**, the session manager auto-deletes the container to conserve CPU and RAM resources.
