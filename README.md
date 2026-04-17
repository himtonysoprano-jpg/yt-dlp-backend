# yt-dlp-backend

A lightweight REST API built with [Hono](https://hono.dev/) and [Bun](https://bun.sh/) that wraps [yt-dlp](https://github.com/yt-dlp/yt-dlp) to provide video metadata, search, and download preparation for a Flutter front-end.

---

## Stack

| Layer | Technology |
|-------|-----------|
| Runtime | [Bun](https://bun.sh/) |
| Framework | [Hono](https://hono.dev/) |
| Video backend | [yt-dlp](https://github.com/yt-dlp/yt-dlp) (system binary) |
| Language | TypeScript |
| Container | Docker (oven/bun base image) |

---

## Running locally

### Prerequisites

- [Bun](https://bun.sh/) ≥ 1.0
- `yt-dlp` installed and available on `$PATH` (`brew install yt-dlp` / `pip install yt-dlp`)
- `ffmpeg` (optional, required for format merging)

```bash
# Install dependencies
bun install

# Start the dev server (auto-reloads on change)
bun --watch index.ts

# Or start without watching
bun run index.ts
```

The server listens on **port 3000** by default. Override with the `PORT` environment variable.

### Docker

```bash
# Build
docker build -t yt-dlp-backend .

# Run
docker run -p 3000:3000 yt-dlp-backend
```

---

## API Reference

All responses are JSON. Error responses always include an `"error"` string field.

### `GET /health`

Liveness probe. Returns `200 OK` when the service is up.

**Response**
```json
{
  "status": "ok",
  "timestamp": "2024-01-15T12:00:00.000Z"
}
```

---

### `GET /info?url=<youtube_url>`

Returns full video metadata and the list of available download formats.

**Query parameters**

| Parameter | Required | Description |
|-----------|----------|-------------|
| `url` | ✅ | Any URL supported by yt-dlp |

**Response**
```json
{
  "id": "dQw4w9WgXcQ",
  "title": "Rick Astley - Never Gonna Give You Up",
  "duration": 212,
  "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
  "uploader": "Rick Astley",
  "upload_date": "20091025",
  "formats": [
    {
      "format_id": "137",
      "ext": "mp4",
      "quality": "1080p",
      "filesize": 123456789,
      "resolution": "1920x1080",
      "fps": 30,
      "vcodec": "avc1.640028",
      "acodec": "none",
      "tbr": 2500.5
    }
  ]
}
```

**Error codes**

| Code | Meaning |
|------|---------|
| `400` | Missing or invalid `url` parameter |
| `404` | Video is unavailable or private |
| `500` | yt-dlp internal error |

---

### `POST /search`

Searches YouTube and returns the top 5 results.

**Request body**
```json
{
  "query": "never gonna give you up"
}
```

**Response**
```json
[
  {
    "id": "dQw4w9WgXcQ",
    "title": "Rick Astley - Never Gonna Give You Up (Official Music Video)",
    "duration": 212,
    "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    "uploader": "Rick Astley"
  }
]
```

**Error codes**

| Code | Meaning |
|------|---------|
| `400` | Missing or empty `query` field |
| `500` | Search failed |

---

### `POST /download`

Resolves the direct download URL for a given video and format, and returns all available format options so the client can present a quality picker.

**Request body**
```json
{
  "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "format": "best"
}
```

| Field | Required | Default | Description |
|-------|----------|---------|-------------|
| `url` | ✅ | — | YouTube (or any yt-dlp-supported) URL |
| `format` | ❌ | `"best"` | yt-dlp format selector (e.g. `"bestvideo+bestaudio"`, `"137"`) |

**Response**
```json
{
  "id": "dQw4w9WgXcQ",
  "title": "Rick Astley - Never Gonna Give You Up",
  "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
  "duration": 212,
  "requestedUrl": "https://rr1---sn-xxx.googlevideo.com/...",
  "format": "bestvideo+bestaudio",
  "ext": "mp4",
  "filesize": 123456789,
  "formats": [ ... ]
}
```

**Error codes**

| Code | Meaning |
|------|---------|
| `400` | Missing or invalid `url` field |
| `404` | Video is unavailable or private |
| `422` | Requested format is not available for this video |
| `500` | yt-dlp internal error |

---

## Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Port the HTTP server listens on |

---

## Deploying to Railway

1. Push this repo to GitHub.
2. Create a new Railway project → **Deploy from GitHub repo**.
3. Railway auto-detects the `Dockerfile` and builds the image.
4. The `GET /health` endpoint is used as the health check.
5. Set any required environment variables in the Railway dashboard.

---

## Format selector cheat-sheet

yt-dlp format selectors you can pass to `POST /download`:

| Selector | Description |
|----------|-------------|
| `best` | Best single-file quality (video + audio) |
| `bestvideo+bestaudio` | Best video merged with best audio (requires ffmpeg) |
| `bestvideo[height<=720]+bestaudio` | Best video up to 720p merged with best audio |
| `worst` | Smallest file size |
| `<format_id>` | Specific format from the `/info` formats list |

---

## License

MIT
