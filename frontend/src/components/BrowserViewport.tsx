import React, { useEffect, useRef } from 'react';
import RFB from '@novnc/novnc';
import { Socket } from 'socket.io-client';

interface BrowserViewportProps {
  vncPort: number;
  socket: Socket | null;
  isConnected: boolean;
  onConnectionStateChange: (state: 'connecting' | 'connected' | 'disconnected') => void;
}

export const BrowserViewport: React.FC<BrowserViewportProps> = ({
  vncPort,
  socket,
  isConnected,
  onConnectionStateChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<RFB | null>(null);

  // Initialize noVNC client
  useEffect(() => {
    if (!vncPort) return;

    onConnectionStateChange('connecting');
    const host = window.location.hostname;
    // websockify endpoint in the container
    const url = `ws://${host}:${vncPort}`;
    console.log(`Connecting noVNC to: ${url}`);

    let rfbInstance: RFB | null = null;

    // Small delay to ensure the container DOM element is rendered
    const timer = setTimeout(() => {
      if (!containerRef.current) return;

      try {
        rfbInstance = new RFB(containerRef.current, url, {
          viewOnly: true, // Disable direct noVNC events, we route them through Socket.IO -> Playwright
        });

        rfbInstance.scaleViewport = true;
        rfbInstance.resizeSession = false; // Xvfb screen remains fixed 1280x800

        rfbInstance.addEventListener('connect', () => {
          console.log('noVNC connected successfully.');
          onConnectionStateChange('connected');
        });

        rfbInstance.addEventListener('disconnect', (detail: any) => {
          console.log('noVNC disconnected:', detail);
          onConnectionStateChange('disconnected');
        });

        rfbRef.current = rfbInstance;
      } catch (err) {
        console.error('Failed to initialize RFB client:', err);
        onConnectionStateChange('disconnected');
      }
    }, 500);

    return () => {
      clearTimeout(timer);
      if (rfbInstance) {
        console.log('Disconnecting VNC connection...');
        try {
          rfbInstance.disconnect();
        } catch (e) {}
      }
      rfbRef.current = null;
    };
  }, [vncPort, onConnectionStateChange]);

  // Forward viewport dimensions to Playwright via WebSocket
  useEffect(() => {
    if (!socket || !isConnected || !containerRef.current) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        // Don't send 0 dimensions
        if (width === 0 || height === 0) return;
        
        socket.emit('control', {
          type: 'resize',
          width: Math.round(width),
          height: Math.round(height),
        });
      }
    });

    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [socket, isConnected]);

  // Translate client-side coordinate events to remote 1280x800 dimensions
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!socket || !isConnected || !containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    // Map the local bounding box to the remote 1280x800 resolution
    const targetX = Math.round(clickX * (1280 / rect.width));
    const targetY = Math.round(clickY * (800 / rect.height));

    socket.emit('control', {
      type: 'click',
      x: targetX,
      y: targetY,
    });
  };

  // Capture keyboard input inside the viewport
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!socket || !isConnected) return;

    const blockedKeys = [
      'Backspace', 'Tab', 'Enter', 'Escape', ' ',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'
    ];
    
    // Stop local browser default actions (like backspacing navigating back, space scrolling down)
    if (blockedKeys.includes(e.key)) {
      e.preventDefault();
    }

    if (e.key.length === 1) {
      socket.emit('control', {
        type: 'type',
        text: e.key,
      });
    } else {
      socket.emit('control', {
        type: 'key',
        key: e.key,
      });
    }
  };

  // Capture scrolling inside the viewport
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!socket || !isConnected) return;
    
    e.preventDefault();

    socket.emit('control', {
      type: 'scroll',
      deltaY: Math.round(e.deltaY),
    });
  };

  return (
    <div
      ref={containerRef}
      className={`browser-viewport-container ${isConnected ? 'focused' : ''}`}
      onMouseDown={handleMouseDown}
      onKeyDown={handleKeyDown}
      onWheel={handleWheel}
      tabIndex={0} // Allows component to capture keyboard events
      style={{
        width: '100%',
        height: '100%',
        position: 'relative',
        outline: 'none',
        overflow: 'hidden',
        cursor: 'crosshair',
        backgroundColor: '#0a0b0e',
      }}
    />
  );
};
