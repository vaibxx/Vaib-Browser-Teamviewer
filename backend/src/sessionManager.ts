import Docker from 'dockerode';
import { chromium, Browser, Page } from 'playwright-core';
import { v4 as uuidv4 } from 'uuid';
import http from 'http';

// Detect Docker socket path based on OS and environment
const isWindows = process.platform === 'win32';
const socketPath = isWindows ? '//./pipe/docker_engine' : '/var/run/docker.sock';

// Initialize Dockerode
// In a Docker-compose setup, socketPath will be /var/run/docker.sock because of the volume mount.
const docker = new Docker({ socketPath });

export interface BrowserSession {
  sessionId: string;
  containerId: string;
  vncPort: number;
  cdpPort: number;
  createdAt: Date;
  lastActive: Date;
  status: 'starting' | 'running' | 'stopped';
  browser?: Browser;
  page?: Page;
  disconnectTimer?: NodeJS.Timeout;
}

class SessionManager {
  private sessions: Map<string, BrowserSession> = new Map();
  private dockerHost: string;
  private imageExistsChecked = false;
  private isRunningInDocker = false;
  private backendNetwork = 'bridge';

  constructor() {
    // If backend is inside a container, connect to sibling container ports via host.docker.internal
    this.dockerHost = process.env.DOCKER_HOST_INTERNAL || 'localhost';
    
    // Start background cleanup interval (every 30 seconds)
    setInterval(() => this.cleanupIdleSessions(), 30000);
  }

  /**
   * Detects if backend runs inside Docker and configures the network for sibling containers.
   */
  public async initialize(): Promise<void> {
    try {
      const os = require('os');
      const myContainerId = os.hostname();
      const myContainer = docker.getContainer(myContainerId);
      const info = await myContainer.inspect();
      const networks = Object.keys(info.NetworkSettings.Networks);
      if (networks.length > 0) {
        this.backendNetwork = networks[0];
        this.isRunningInDocker = true;
        console.log(`SessionManager: Running in Docker container. Network for sibling containers: ${this.backendNetwork}`);
      }
    } catch (err) {
      console.log('SessionManager: Running on host system (not inside Docker container).');
    }
  }

  /**
   * Helper to verify if our custom browser image exists in the local Docker daemon
   */
  private async ensureDockerImage(): Promise<void> {
    if (this.imageExistsChecked) return;
    
    try {
      const images = await docker.listImages();
      const hasImage = images.some(img => 
        img.RepoTags && img.RepoTags.includes('remote-browser-image:latest')
      );
      
      if (!hasImage) {
        console.warn('WARNING: "remote-browser-image:latest" not found in local Docker daemon. The first session creation might fail if Docker needs to build/pull it.');
      } else {
        console.log('Found remote-browser-image:latest in Docker daemon.');
        this.imageExistsChecked = true;
      }
    } catch (error: any) {
      console.error('Error connecting to Docker daemon:', error.message);
      throw new Error(`Docker daemon not accessible. Ensure Docker is running. Detail: ${error.message}`);
    }
  }

  /**
   * Spins up a new Docker container, waits for browser CDP server to be ready,
   * connects Playwright over CDP, and stores the session.
   */
  public async createSession(): Promise<BrowserSession> {
    await this.ensureDockerImage();

    const sessionId = uuidv4();
    console.log(`Creating browser session: ${sessionId}`);

    // Build HostConfig dynamically depending on environment
    const hostConfig: any = {
      PortBindings: {
        '6080/tcp': [{ HostPort: '' }], // Random host port for noVNC
        '9222/tcp': [{ HostPort: '' }]  // Random host port for Playwright CDP
      },
      // Allocate shared memory (Chromium crashes inside docker without sufficient shm)
      ShmSize: 2 * 1024 * 1024 * 1024 // 2GB
    };

    if (this.isRunningInDocker) {
      // Place browser container in the same Docker network as backend
      hostConfig.NetworkMode = this.backendNetwork;
    }

    // Create the Docker container with dynamic port bindings
    const container = (await docker.createContainer({
      Image: 'remote-browser-image:latest',
      name: `remote-browser-${sessionId}`,
      ExposedPorts: {
        '6080/tcp': {},
        '9222/tcp': {}
      },
      HostConfig: hostConfig
    })) as any;

    console.log(`Container created. Container ID: ${container.id}. Starting...`);
    await container.start();

    // Inspect the container to discover what dynamic host ports were allocated
    const info = await container.inspect();
    const vncPorts = info.NetworkSettings.Ports['6080/tcp'];
    const cdpPorts = info.NetworkSettings.Ports['9222/tcp'];

    if (!vncPorts || vncPorts.length === 0 || !cdpPorts || cdpPorts.length === 0) {
      // Cleanup on failure
      await container.stop().catch(() => {});
      await container.remove().catch(() => {});
      throw new Error('Docker did not allocate dynamic ports.');
    }

    const vncPort = parseInt(vncPorts[0].HostPort, 10);
    const cdpPort = parseInt(cdpPorts[0].HostPort, 10);

    console.log(`Session ${sessionId} ports allocated: VNC -> ${vncPort}, CDP -> ${cdpPort}`);

    // Create the starting session record
    const session: BrowserSession = {
      sessionId,
      containerId: container.id,
      vncPort,
      cdpPort,
      createdAt: new Date(),
      lastActive: new Date(),
      status: 'starting'
    };
    this.sessions.set(sessionId, session);

    // Connect directly using container IP address inside the Docker network if running in container
    const containerIp = this.isRunningInDocker
      ? info.NetworkSettings.Networks[this.backendNetwork]?.IPAddress
      : null;
    const cdpHost = (this.isRunningInDocker && containerIp) ? containerIp : this.dockerHost;
    const cdpPortToConnect = this.isRunningInDocker ? 9222 : cdpPort;

    if (this.isRunningInDocker && !containerIp) {
      console.warn(`Warning: Could not resolve container IP address on network ${this.backendNetwork}.`);
    }

    try {
      // Wait for Chromium CDP endpoint to be responsive (60 retries * 500ms = 30s)
      await this.waitForCDP(cdpHost, cdpPortToConnect, 60);

      // Connect Playwright over CDP
      console.log(`Connecting Playwright to CDP server at http://${cdpHost}:${cdpPortToConnect}...`);
      const browser = await chromium.connectOverCDP(`http://${cdpHost}:${cdpPortToConnect}`);
      
      // Get the existing page created during start.sh or create a new one
      const contexts = browser.contexts();
      if (contexts.length === 0) {
        throw new Error('No browser context created in remote Chromium.');
      }
      const context = contexts[0];
      
      // Wait for at least one page to be open
      let page = context.pages()[0];
      if (!page) {
        page = await context.newPage();
      }

      session.browser = browser;
      session.page = page;
      session.status = 'running';
      session.lastActive = new Date();
      console.log(`Playwright successfully connected for session ${sessionId}. Page ready.`);

      return session;
    } catch (err) {
      console.error(`Failed to initialize session ${sessionId}:`, err);
      // Clean up failed session
      await this.destroySession(sessionId);
      throw err;
    }
  }

  /**
   * Polls the CDP version endpoint until the browser is fully up and running.
   */
  private async waitForCDP(host: string, port: number, retries = 60): Promise<void> {
    let lastError = '';
    for (let i = 0; i < retries; i++) {
      try {
        const result = await new Promise<{ isReady: boolean; error?: string }>((resolve) => {
          // Connect via direct container IP/name or localhost host IP
          const req = http.get(`http://${host}:${port}/json/version`, (res) => {
            if (res.statusCode === 200) {
              resolve({ isReady: true });
            } else {
              resolve({ isReady: false, error: `HTTP Status Code ${res.statusCode}` });
            }
          });
          req.on('error', (err) => resolve({ isReady: false, error: err.message }));
          req.end();
        });

        if (result.isReady) return;
        if (result.error) {
          lastError = result.error;
        }
      } catch (e: any) {
        lastError = e.message;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(`CDP server on port ${port} did not become responsive after ${retries} retries. Last state/error: ${lastError}`);
  }

  /**
   * Stops and removes the Docker container, closes Playwright, and cleans up state.
   */
  public async destroySession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    console.log(`Destroying browser session: ${sessionId}`);
    
    // Clear any active disconnect timer
    if (session.disconnectTimer) {
      clearTimeout(session.disconnectTimer);
    }

    session.status = 'stopped';

    // Close Playwright browser client connection
    if (session.browser) {
      try {
        await session.browser.close();
      } catch (e) {
        // Might already be closed or unreachable
      }
    }

    // Stop and remove Docker container
    try {
      const container = docker.getContainer(session.containerId);
      console.log(`Stopping Docker container ${session.containerId}...`);
      await container.stop({ t: 2 }).catch(() => {});
      console.log(`Removing Docker container ${session.containerId}...`);
      await container.remove({ force: true }).catch(() => {});
    } catch (err: any) {
      console.error(`Error removing container ${session.containerId}:`, err.message);
    }

    this.sessions.delete(sessionId);
    console.log(`Session ${sessionId} completely cleaned up.`);
  }

  /**
   * Retrieves an active browser session by ID.
   */
  public getSession(sessionId: string): BrowserSession | undefined {
    const session = this.sessions.get(sessionId);
    if (session && session.status === 'running') {
      session.lastActive = new Date(); // Update activity
      return session;
    }
    return undefined;
  }

  /**
   * Lists all active session summaries
   */
  public listSessions() {
    return Array.from(this.sessions.values()).map(s => ({
      sessionId: s.sessionId,
      containerId: s.containerId,
      vncPort: s.vncPort,
      cdpPort: s.cdpPort,
      createdAt: s.createdAt,
      lastActive: s.lastActive,
      status: s.status
    }));
  }

  /**
   * Schedules a container cleanup when a WebSocket client disconnects.
   * Gives them 30 seconds to reconnect before deleting the container.
   */
  public handleClientDisconnect(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    console.log(`Client disconnected from session ${sessionId}. Scheduling cleanup in 30 seconds...`);
    
    if (session.disconnectTimer) {
      clearTimeout(session.disconnectTimer);
    }

    session.disconnectTimer = setTimeout(async () => {
      console.log(`Cleanup timer fired. Session ${sessionId} client did not reconnect.`);
      await this.destroySession(sessionId);
    }, 30000); // 30 seconds grace period
  }

  /**
   * Cleans up disconnect timers if the user reconnects.
   */
  public handleClientReconnect(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    if (session.disconnectTimer) {
      console.log(`Client reconnected to session ${sessionId}. Canceling cleanup timer.`);
      clearTimeout(session.disconnectTimer);
      session.disconnectTimer = undefined;
    }
    session.lastActive = new Date();
  }

  /**
   * Destroys any session that has been idle for more than 10 minutes.
   */
  private async cleanupIdleSessions(): Promise<void> {
    const now = new Date();
    const IDLE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

    for (const [sessionId, session] of this.sessions.entries()) {
      const elapsed = now.getTime() - session.lastActive.getTime();
      if (elapsed > IDLE_TIMEOUT_MS) {
        console.log(`Session ${sessionId} has been idle for ${Math.round(elapsed / 1000 / 60)} minutes. Destroying...`);
        await this.destroySession(sessionId);
      }
    }
  }
}

export const sessionManager = new SessionManager();
