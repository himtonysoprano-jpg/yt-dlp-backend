# yt-dlp-backend

A lightweight REST API built with [Hono](https://hono.dev/) and [Bun](https://bun.sh/) that wraps [yt-dlp](https://github.com/yt-dlp/yt-dlp) to provide video metadata, search, and download preparation for a Flutter client application.

---

## Stack

| Layer | Technology |
|-------|-----------|
| Runtime | [Bun](https://bun.sh/) |
| Framework | [Hono](https://hono.dev/) |
| Video backend | [yt-dlp](https://github.com/yt-dlp/yt-dlp) via [yt-dlp-wrap](https://github.com/foxesdocode/yt-dlp-wrap) |
| Container | Docker (oven/bun base image) |

---

## Getting started

### Local development (requires Bun + yt-dlp installed)

```bash
# Install dependencies
bun install

# Start the server (hot-reload)
bun --watch index.ts
```

### Docker

```bash
# Build
docker build -t yt-dlp-backend .

# Run
docker run -p 3000:3000 yt-dlp-backend
```

The server listens on **port 3000** by default. Override with the `PORT` environment variable.

---

## API reference

All responses are JSON. Error responses always include an `error` string field.

---

### `GET /health`

Liveness probe. Returns immediately without invoking yt-dlp.

**Response 200**
```json
{
  "status": "ok",
  "timestamp": "2024-01-15T12:00:00.000Z"
}
```

---

### `GET /info?url=<youtube_url>`

Fetches full metadata for a single video URL, including every available download format.

**Query parameters**

| Parameter | Required | Description |
|-----------|----------|-------------|
| `url` | ✅ | Any URL supported by yt-dlp (YouTube, Vimeo, SoundCloud, …) |

**Response 200**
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
      "filesize": 148234240,
      "resolution": "1920x1080",
      "fps": 25,
      "vcodec": "avc1.640028",
      "acodec": "none",
      "tbr": 4500.5
    }
  ]
}
```

**Error responses**

| Status | Reason |
|--------|--------|
| 400 | `url` query parameter is missing or not a valid URL |
| 500 | yt-dlp failed to fetch the video info |

---

### `POST /search`

Searches YouTube and returns the top 5 results. Uses yt-dlp's built-in `ytsearch:` prefix — no YouTube API key required.

**Request body**
```json
{
  "query": "never gonna give you up"
}
```

**Response 200**
```json
{
  "results": [
    {
      "id": "dQw4w9WgXcQ",
      "title": "Rick Astley - Never Gonna Give You Up (Official Music Video)",
      "duration": 212,
      "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      "uploader": "Rick Astley"
    }
  ]
}
```

**Error responses**

| Status | Reason |
|--------|--------|
| 400 | Request body is not valid JSON, or `query` field is missing / empty |
| 500 | yt-dlp search failed |

---

### `POST /download`

Resolves the direct CDN download URL for a given video and format. The Flutter client can use the returned `download_url` to stream or save the file directly — binary data never passes through this server.

**Request body**
```json
{
  "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "format": "best"
}
```

| Field | Required | Default | Description |
|-------|----------|---------|-------------|
| `url` | ✅ | — | Video URL |
| `format` | ❌ | `"best"` | Any [yt-dlp format selector](https://github.com/yt-dlp/yt-dlp#format-selection) e.g. `"bestvideo+bestaudio"`, `"137"`, `"mp4"` |

**Response 200**
```json
{
  "id": "dQw4w9WgXcQ",
  "title": "Rick Astley - Never Gonna Give You Up",
  "duration": 212,
  "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
  "uploader": "Rick Astley",
  "selected_format": {
    "format_id": "22",
    "ext": "mp4",
    "quality": "720p",
    "filesize": 52428800
  },
  "download_url": "https://rr1---sn-xxx.googlevideo.com/...",
  "all_formats": [
    {
      "format_id": "137",
      "ext": "mp4",
      "quality": "1080p",
      "filesize": 148234240
    }
  ]
}
```

**Error responses**

| Status | Reason |
|--------|--------|
| 400 | Request body is not valid JSON, `url` is missing, or URL is invalid |
| 500 | yt-dlp failed to resolve the download URL |

---

## Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Port the HTTP server listens on |

---

## Deployment on Railway

1. Connect this repository to a new Railway service.
2. Railway will auto-detect the `Dockerfile` and build it.
3. Set the `PORT` variable if you need a non-default port (Railway injects it automatically).
4. The `/health` endpoint is used as the health-check path.

---

## Notes

- Direct CDN URLs returned by `/download` are time-limited and IP-bound by YouTube. They should be used immediately and not cached.
- yt-dlp is installed as a standalone binary from the [official GitHub releases](https://github.com/yt-dlp/yt-dlp/releases) so it can be updated independently of the Node package.
- ffmpeg is bundled in the Docker image to support formats that require muxing (e.g. `bestvideo+bestaudio`).
