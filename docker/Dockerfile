FROM mcr.microsoft.com/playwright:v1.60.0-jammy

# Set environment variables
ENV DEBIAN_FRONTEND=noninteractive
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# Install Xvfb, x11vnc, novnc, websockify, and socat
RUN apt-get update && apt-get install -y \
    xvfb \
    x11vnc \
    novnc \
    websockify \
    socat \
    && rm -rf /var/lib/apt/lists/*

# Symlink vnc.html to index.html for easier root URL access in noVNC
RUN ln -s /usr/share/novnc/vnc.html /usr/share/novnc/index.html

# Set working directory
WORKDIR /app

# Copy package configuration and install dependencies
COPY package.json ./
RUN npm install

# Copy application files
COPY launch.js ./
COPY start.sh ./

# Make start script executable
RUN chmod +x start.sh

# Expose noVNC port (6080) and Chromium CDP port (9222)
EXPOSE 6080 9222

# Start the services
ENTRYPOINT ["./start.sh"]
