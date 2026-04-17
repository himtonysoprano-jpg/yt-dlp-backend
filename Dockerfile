# ---------------------------------------------------------------------------
# yt-dlp Backend – Dockerfile
#
# Multi-stage build:
#   Stage 1 (deps)   – install Node/Bun dependencies
#   Stage 2 (runner) – lean production image with yt-dlp installed
# ---------------------------------------------------------------------------

# ── Stage 1: install dependencies ──────────────────────────────────────────
FROM oven/bun:latest AS deps

WORKDIR /app

# Copy manifest files first so Docker can cache the layer
COPY package.json bun.lockb* ./

# Install production dependencies only
RUN bun install --frozen-lockfile --production


# ── Stage 2: production runner ─────────────────────────────────────────────
FROM oven/bun:latest AS runner

WORKDIR /app

# Install system dependencies:
#   python3        – required by yt-dlp
#   ffmpeg         – required for merging video+audio streams
#   curl           – used to download the yt-dlp binary
#   ca-certificates – HTTPS support
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    ffmpeg \
    curl \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Install yt-dlp from the official GitHub release (always latest stable)
RUN curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp \
      -o /usr/bin/yt-dlp \
  && chmod +x /usr/bin/yt-dlp

# Verify the installation
RUN yt-dlp --version

# Copy pre-built node_modules from the deps stage
COPY --from=deps /app/node_modules ./node_modules

# Copy application source
COPY . .

# Expose the API port
EXPOSE 3000

# Health check – Railway and Docker Compose will use this
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:3000/health || exit 1

# Start the server
CMD ["bun", "run", "index.ts"]
