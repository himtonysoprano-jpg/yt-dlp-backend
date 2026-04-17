# ---------------------------------------------------------------------------
# yt-dlp Backend – Dockerfile
#
# Multi-stage build:
#   Stage 1 (deps)   – Install npm dependencies with Bun
#   Stage 2 (runner) – Lean production image with yt-dlp installed
# ---------------------------------------------------------------------------

# ── Stage 1: dependency installation ────────────────────────────────────────
FROM oven/bun:latest AS deps

WORKDIR /app

# Copy only the manifest first so Docker can cache this layer independently
# of source-code changes.
COPY package.json ./

RUN bun install --frozen-lockfile 2>/dev/null || bun install

# ── Stage 2: production runner ───────────────────────────────────────────────
FROM oven/bun:latest AS runner

WORKDIR /app

# Install system dependencies:
#   python3        – required by yt-dlp
#   ffmpeg         – required for merging video+audio streams
#   curl           – used to download the yt-dlp binary
#   ca-certificates – HTTPS support
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    ffmpeg \
    curl \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Install the latest yt-dlp release binary directly from GitHub.
# Using the standalone binary avoids Python packaging issues and always
# gives us the most up-to-date extractor patches.
RUN curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp \
      -o /usr/local/bin/yt-dlp \
  && chmod +x /usr/local/bin/yt-dlp

# Copy pre-installed node_modules from the deps stage.
COPY --from=deps /app/node_modules ./node_modules

# Copy application source.
COPY . .

# Expose the API port (matches the default in index.ts).
EXPOSE 3000

# Health check so Railway / Docker knows when the container is ready.
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:3000/health || exit 1

# Start the Bun server.
CMD ["bun", "run", "index.ts"]
