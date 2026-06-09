import express from 'express';
import cors from 'cors';
import http from 'http';
import { Server } from 'socket.io';
import dotenv from 'dotenv';
import { sessionManager } from './sessionManager';

// Load environment configurations
dotenv.config();

const app = express();
const port = process.env.PORT || 3000;

// Enable CORS and JSON parsing
app.use(cors());
app.use(express.json());

// Setup HTTP Server and Socket.IO
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*', // Allow all origins for dev simplicity
    methods: ['GET', 'POST']
  }
});

// --- HTTP Routes ---

/**
 * Health check endpoint
 */
app.get('/health', (req, res) => {
  res.json({ status: 'OK', time: new Date() });
});

/**
 * Start a new remote browser session
 */
app.post('/browser/start', async (req, res) => {
  try {
    const session = await sessionManager.createSession();
    res.json({
      success: true,
      sessionId: session.sessionId,
      vncPort: session.vncPort,
      cdpPort: session.cdpPort,
      status: session.status
    });
  } catch (error: any) {
    console.error('Error starting session:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to start browser container'
    });
  }
});

/**
 * Stop and destroy an active browser session
 */
app.post('/browser/stop', async (req, res) => {
  const { sessionId } = req.body;
  
  if (!sessionId) {
    res.status(400).json({ success: false, error: 'sessionId is required' });
    return;
  }

  try {
    await sessionManager.destroySession(sessionId);
    res.json({ success: true, message: `Session ${sessionId} terminated.` });
  } catch (error: any) {
    console.error(`Error stopping session ${sessionId}:`, error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * Get system status and list active sessions
 */
app.get('/browser/status', (req, res) => {
  try {
    const activeSessions = sessionManager.listSessions();
    res.json({
      success: true,
      count: activeSessions.length,
      sessions: activeSessions
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// --- WebSocket Event Handlers ---

io.on('connection', (socket) => {
  let joinedSessionId: string | null = null;

  console.log(`Socket connected: ${socket.id}`);

  // Register client to a specific session
  socket.on('join-session', ({ sessionId }) => {
    if (!sessionId) return;
    
    const session = sessionManager.getSession(sessionId);
    if (!session) {
      socket.emit('error', { message: 'Session not found or expired.' });
      return;
    }

    joinedSessionId = sessionId;
    socket.join(sessionId);
    sessionManager.handleClientReconnect(sessionId);
    
    console.log(`Socket ${socket.id} joined session: ${sessionId}`);
    socket.emit('joined', { sessionId, status: 'connected' });
  });

  // Handle browser control inputs
  socket.on('control', async (data) => {
    if (!joinedSessionId) return;

    const session = sessionManager.getSession(joinedSessionId);
    if (!session || !session.page) {
      socket.emit('session-expired', { message: 'Session is no longer running.' });
      return;
    }

    try {
      const { type } = data;

      switch (type) {
        case 'click': {
          const { x, y } = data;
          await session.page.mouse.click(x, y);
          break;
        }

        case 'type': {
          const { text } = data;
          await session.page.keyboard.type(text);
          break;
        }

        case 'key': {
          const { key } = data;
          await session.page.keyboard.press(key);
          break;
        }

        case 'scroll': {
          const { deltaY } = data;
          // page.mouse.wheel takes deltaX, deltaY
          await session.page.mouse.wheel(0, deltaY);
          break;
        }

        case 'resize': {
          const { width, height } = data;
          await session.page.setViewportSize({ width, height });
          break;
        }

        case 'navigate': {
          const { url } = data;
          let targetUrl = url;
          if (!/^https?:\/\//i.test(url)) {
            targetUrl = `https://${url}`;
          }
          console.log(`Session ${joinedSessionId} navigating to: ${targetUrl}`);
          await session.page.goto(targetUrl).catch((e) => {
            console.error(`Navigation error in session ${joinedSessionId}:`, e.message);
          });
          break;
        }

        case 'back': {
          await session.page.goBack().catch(() => {});
          break;
        }

        case 'forward': {
          await session.page.goForward().catch(() => {});
          break;
        }

        case 'reload': {
          await session.page.reload().catch(() => {});
          break;
        }

        default:
          console.warn(`Unknown control event type: ${type}`);
      }
      
      // Update session activity time
      session.lastActive = new Date();
    } catch (err: any) {
      console.error(`Error handling control event for session ${joinedSessionId}:`, err.message);
    }
  });

  // Handle client disconnect
  socket.on('disconnect', () => {
    console.log(`Socket disconnected: ${socket.id}`);
    if (joinedSessionId) {
      sessionManager.handleClientDisconnect(joinedSessionId);
    }
  });
});

// Initialize SessionManager network detection and start the server
sessionManager.initialize().then(() => {
  server.listen(port, () => {
    console.log(`Backend server running on port ${port}`);
  });
}).catch(err => {
  console.error('Failed to initialize SessionManager network settings:', err);
  process.exit(1);
});
