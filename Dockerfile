FROM node:20-slim

# Install system dependencies including ffmpeg
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy dependency manifests
COPY package.json bun.lock* package-lock.json* ./

# Install all dependencies including devDependencies (needed for tsx runtime and build)
RUN npm install

# Copy full source code
COPY . .

# Build frontend assets into dist/
RUN npm run build

# Production runtime configuration
ENV NODE_ENV=production
EXPOSE 3000

# Start server using tsx
CMD ["npx", "tsx", "server.ts"]
