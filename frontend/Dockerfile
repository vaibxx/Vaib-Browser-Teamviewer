# Build Stage
FROM node:20-alpine AS build

WORKDIR /app

# Copy dependency configs and install
COPY package*.json ./
RUN npm install

# Copy source code and build
COPY . .
RUN npm run build

# Nginx Production Stage
FROM nginx:alpine

# Copy built static files to Nginx default folder
COPY --from=build /app/dist /usr/share/nginx/html

# Expose HTTP port
EXPOSE 80

# Start server
CMD ["nginx", "-g", "daemon off;"]
