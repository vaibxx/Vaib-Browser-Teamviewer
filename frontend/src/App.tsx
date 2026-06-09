import { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { io, Socket } from 'socket.io-client';
import {
  Play,
  Square,
  RotateCw,
  ArrowLeft,
  ArrowRight,
  Globe,
  Terminal,
  Cpu,
  Clock,
  ShieldAlert,
  CheckCircle2,
  Loader2
} from 'lucide-react';
import { BrowserViewport } from './components/BrowserViewport';

const BACKEND_URL = `http://${window.location.hostname}:3000`;

export default function App() {
  // Session management state
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [vncPort, setVncPort] = useState<number | null>(null);
  const [sessionStatus, setSessionStatus] = useState<'idle' | 'starting' | 'running' | 'stopping'>('idle');
  const [vncStatus, setVncStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [error, setError] = useState<string | null>(null);

  // Address bar and sessions state
  const [urlInput, setUrlInput] = useState('https://www.google.com');
  const [activeSessions, setActiveSessions] = useState<any[]>([]);
  const [elapsedTime, setElapsedTime] = useState(0);

  const socketRef = useRef<Socket | null>(null);
  const timerRef = useRef<any>(null);

  // Poll active sessions in the background
  useEffect(() => {
    fetchActiveSessions();
    const interval = setInterval(fetchActiveSessions, 10000);
    return () => clearInterval(interval);
  }, []);

  // Timer for active session duration
  useEffect(() => {
    if (sessionStatus === 'running') {
      timerRef.current = setInterval(() => {
        setElapsedTime((prev) => prev + 1);
      }, 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
      setElapsedTime(0);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [sessionStatus]);

  // Handle Socket.IO connection when sessionId becomes available
  useEffect(() => {
    if (!sessionId) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      return;
    }

    console.log(`Connecting Socket.IO client to: ${BACKEND_URL}`);
    const socket = io(BACKEND_URL);
    socketRef.current = socket;

    socket.on('connect', () => {
      console.log('Socket.IO connected to backend. Requesting join...');
      socket.emit('join-session', { sessionId });
    });

    socket.on('joined', (data) => {
      console.log('Joined session room successfully:', data);
    });

    socket.on('session-expired', (data) => {
      setError(data.message || 'Session expired.');
      cleanupLocalSession();
    });

    socket.on('error', (data) => {
      setError(data.message || 'An error occurred.');
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [sessionId]);

  const fetchActiveSessions = async () => {
    try {
      const res = await axios.get(`${BACKEND_URL}/browser/status`);
      if (res.data.success) {
        setActiveSessions(res.data.sessions);
      }
    } catch (e) {
      console.error('Error fetching status:', e);
    }
  };

  const startBrowser = async () => {
    setError(null);
    setSessionStatus('starting');
    try {
      const res = await axios.post(`${BACKEND_URL}/browser/start`);
      if (res.data.success) {
        setSessionId(res.data.sessionId);
        setVncPort(res.data.vncPort);
        setSessionStatus('running');
        fetchActiveSessions();
      } else {
        setError(res.data.error || 'Failed to start browser container.');
        setSessionStatus('idle');
      }
    } catch (err: any) {
      console.error('Failed to start browser:', err);
      setError(err.response?.data?.error || err.message || 'Network error starting browser.');
      setSessionStatus('idle');
    }
  };

  const stopBrowser = async () => {
    if (!sessionId) return;
    setSessionStatus('stopping');
    try {
      await axios.post(`${BACKEND_URL}/browser/stop`, { sessionId });
      cleanupLocalSession();
      fetchActiveSessions();
    } catch (err: any) {
      console.error('Failed to stop browser:', err);
      setError(err.response?.data?.error || err.message || 'Failed to stop browser container.');
      cleanupLocalSession();
    }
  };

  const cleanupLocalSession = () => {
    setSessionId(null);
    setVncPort(null);
    setSessionStatus('idle');
    setVncStatus('disconnected');
  };

  // Browser controls via Socket.IO
  const handleNavigate = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!socketRef.current || sessionStatus !== 'running') return;
    socketRef.current.emit('control', { type: 'navigate', url: urlInput });
  };

  const handleShortcutClick = (url: string) => {
    setUrlInput(url);
    if (socketRef.current && sessionStatus === 'running') {
      socketRef.current.emit('control', { type: 'navigate', url });
    }
  };

  const handleBrowserControl = (type: 'back' | 'forward' | 'reload') => {
    if (!socketRef.current || sessionStatus !== 'running') return;
    socketRef.current.emit('control', { type });
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="app-container">
      {/* Top Navigation Bar */}
      <header className="app-header">
        <div className="header-logo">
          <Globe className="logo-icon text-indigo" />
          <h1>Vaib  <span className="gradient-text">Browser Teamviewer</span></h1>
        </div>

        <div className="header-status">
          {sessionStatus === 'running' && (
            <div className="status-badge connected">
              <span className="pulse-dot"></span>
              Container Live
            </div>
          )}
          {sessionStatus === 'starting' && (
            <div className="status-badge warning">
              <Loader2 className="animate-spin text-amber" size={16} />
              Spawning Sandbox...
            </div>
          )}
          {sessionStatus === 'stopping' && (
            <div className="status-badge warning">
              <Loader2 className="animate-spin text-amber" size={16} />
              Tearing Down...
            </div>
          )}
          {sessionStatus === 'idle' && (
            <div className="status-badge offline">
              Offline
            </div>
          )}
        </div>
      </header>

      {/* Main Workspace Layout */}
      <main className="app-main">
        {/* Left Control Sidebar */}
        <section className="app-sidebar">
          <div className="card glass-card">
            <h2>Control Panel</h2>
            <p className="card-subtitle">Launch isolated ephemeral sandbox browsers instantly.</p>

            <div className="control-actions">
              {sessionStatus === 'idle' ? (
                <button className="btn btn-primary" onClick={startBrowser}>
                  <Play size={18} />
                  Start Browser
                </button>
              ) : (
                <button
                  className="btn btn-danger"
                  onClick={stopBrowser}
                  disabled={sessionStatus === 'stopping'}
                >
                  <Square size={18} />
                  Stop Browser
                </button>
              )}
            </div>

            {error && (
              <div className="alert alert-error">
                <ShieldAlert size={20} className="alert-icon" />
                <div className="alert-content">
                  <strong>Error:</strong> {error}
                </div>
              </div>
            )}
          </div>

          {/* Session Statistics Card */}
          {sessionStatus === 'running' && sessionId && (
            <div className="card glass-card stats-card">
              <h2>Session Statistics</h2>
              <div className="stats-list">
                <div className="stat-item">
                  <div className="stat-label">
                    <Terminal size={14} /> ID
                  </div>
                  <div className="stat-value font-mono" title={sessionId}>
                    {sessionId.substring(0, 8)}...
                  </div>
                </div>
                <div className="stat-item">
                  <div className="stat-label">
                    <Cpu size={14} /> Display Port
                  </div>
                  <div className="stat-value font-mono">
                    {vncPort ? `VNC:${vncPort}` : 'Loading'}
                  </div>
                </div>
                <div className="stat-item">
                  <div className="stat-label">
                    <Clock size={14} /> Duration
                  </div>
                  <div className="stat-value font-mono">
                    {formatTime(elapsedTime)}
                  </div>
                </div>
                <div className="stat-item">
                  <div className="stat-label">
                    <CheckCircle2 size={14} /> VNC status
                  </div>
                  <div className={`stat-value font-semibold ${vncStatus === 'connected' ? 'text-green' : 'text-amber'}`}>
                    {vncStatus.toUpperCase()}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Infrastructure status list */}
          <div className="card glass-card active-sessions-card">
            <h2>Container Fleet</h2>
            <div className="active-sessions-list">
              {activeSessions.length === 0 ? (
                <div className="empty-sessions">
                  No containers running currently.
                </div>
              ) : (
                activeSessions.map((session) => (
                  <div
                    key={session.sessionId}
                    className={`session-row ${session.sessionId === sessionId ? 'active' : ''}`}
                  >
                    <div className="session-id-indicator">
                      <span className="dot font-mono">{session.sessionId.substring(0, 5)}</span>
                      <span className="ports font-mono">Port: {session.vncPort}</span>
                    </div>
                    <div className="session-uptime font-mono">
                      {Math.round((new Date().getTime() - new Date(session.createdAt).getTime()) / 1000)}s
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>

        {/* Right Browser Viewport */}
        <section className="app-viewport-section">
          {sessionStatus === 'running' && vncPort ? (
            <div className="viewport-wrapper">
              {/* Remote Browser Bar */}
              <div className="browser-bar">
                <div className="navigation-controls">
                  <button onClick={() => handleBrowserControl('back')} title="Back" className="nav-btn">
                    <ArrowLeft size={16} />
                  </button>
                  <button onClick={() => handleBrowserControl('forward')} title="Forward" className="nav-btn">
                    <ArrowRight size={16} />
                  </button>
                  <button onClick={() => handleBrowserControl('reload')} title="Reload" className="nav-btn">
                    <RotateCw size={16} />
                  </button>
                </div>

                <form onSubmit={handleNavigate} className="address-bar-form">
                  <div className="address-input-wrapper">
                    <Globe size={14} className="address-globe" />
                    <input
                      type="text"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="Type web address or search query..."
                      className="address-input"
                    />
                  </div>
                  <button type="submit" className="go-btn">Navigate</button>
                </form>
              </div>

              {/* actual viewport */}
              <div className="viewport-viewport">
                <BrowserViewport
                  vncPort={vncPort}
                  socket={socketRef.current}
                  isConnected={sessionStatus === 'running'}
                  onConnectionStateChange={setVncStatus}
                />
              </div>
            </div>
          ) : (
            <div className="viewport-placeholder glass-card">
              {sessionStatus === 'starting' ? (
                <div className="placeholder-loading">
                  <Loader2 className="animate-spin text-indigo spinner-large" />
                  <h3>Spawning Isolated Container</h3>
                  <p>Configuring Xvfb display buffers and starting Chromium sandboxed process...</p>
                </div>
              ) : (
                <div className="placeholder-idle">
                  <Globe className="globe-large text-indigo-fade" />
                  <h2>Isolated Remote Browser Sandbox</h2>
                  <p>Click "Start Browser" to spawn an ephemeral Chromium instance inside a Docker container. Interactively navigate websites using your mouse and keyboard, with full session isolation.</p>

                  <div className="shortcut-box">
                    <span>Try starting with these links:</span>
                    <div className="shortcut-buttons">
                      <button onClick={() => handleShortcutClick('https://www.google.com')}>Google</button>
                      <button onClick={() => handleShortcutClick('https://github.com')}>GitHub</button>
                      <button onClick={() => handleShortcutClick('https://news.ycombinator.com')}>Hacker News</button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
