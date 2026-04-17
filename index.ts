/**
 * yt-dlp Backend API
 *
 * A Hono-based REST API that wraps yt-dlp to provide video metadata,
 * search, and download preparation for a Flutter front-end.
 *
 * Endpoints:
 *   GET  /health          – Liveness probe
 *   GET  /info?url=<url>  – Video metadata + available formats
 *   POST /search          – YouTube search (top 5 results)
 *   POST /download        – Resolve download URL + format options
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import YTDlpWrap from "yt-dlp-wrap";

// ---------------------------------------------------------------------------
// Initialisation
// ---------------------------------------------------------------------------

const app = new Hono();
const ytDlp = new YTDlpWrap("/usr/bin/yt-dlp"); // installed via apt in Docker

// ---------------------------------------------------------------------------
// Global middleware
// ---------------------------------------------------------------------------

app.use("*", logger());
app.use(
  "*",
  cors({
    origin: "*", // tighten this in production if needed
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
  })
);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface VideoFormat {
  format_id: string;
  ext: string;
  quality: string;
  filesize: number | null;
  resolution?: string;
  fps?: number | null;
  vcodec?: string;
  acodec?: string;
  tbr?: number | null;
}

interface VideoMetadata {
  id: string;
  title: string;
  duration: number;
  thumbnail: string;
  uploader: string;
  upload_date: string;
  formats: VideoFormat[];
}

interface SearchResult {
  id: string;
  title: string;
  duration: number;
  thumbnail: string;
  uploader: string;
}

// ---------------------------------------------------------------------------
// Helper – run yt-dlp and return parsed JSON
// ---------------------------------------------------------------------------

/**
 * Executes yt-dlp with the supplied arguments and returns the parsed JSON
 * output.  Throws a structured error on failure so callers can surface a
 * meaningful HTTP response.
 */
async function runYtDlp(args: string[]): Promise<any> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";

    const proc = ytDlp.exec(args);

    proc.on("ytDlpEvent", (_eventType: string, data: string) => {
      stdout += data;
    });

    proc.on("error", (err: Error) => {
      reject(new Error(`yt-dlp process error: ${err.message}`));
    });

    proc.on("close", (code: number) => {
      if (code !== 0) {
        // Surface the most useful part of stderr to the caller
        const detail = stderr.split("\n").filter(Boolean).pop() ?? "Unknown error";
        reject(new Error(`yt-dlp exited with code ${code}: ${detail}`));
        return;
      }

      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error("Failed to parse yt-dlp JSON output"));
      }
    });

    // Capture stderr separately so we can include it in error messages
    const rawProc = proc as any;
    if (rawProc.stderr) {
      rawProc.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
    }
  });
}

/**
 * Normalises a raw yt-dlp format entry into the subset our API exposes.
 */
function normaliseFormat(f: any): VideoFormat {
  // Build a human-readable quality label
  let quality = "unknown";
  if (f.height) {
    quality = `${f.height}p`;
  } else if (f.abr) {
    quality = `${Math.round(f.abr)}kbps (audio)`;
  } else if (f.format_note) {
    quality = f.format_note;
  }

  return {
    format_id: f.format_id ?? "",
    ext: f.ext ?? "",
    quality,
    filesize: f.filesize ?? f.filesize_approx ?? null,
    resolution: f.resolution ?? (f.width && f.height ? `${f.width}x${f.height}` : undefined),
    fps: f.fps ?? null,
    vcodec: f.vcodec ?? undefined,
    acodec: f.acodec ?? undefined,
    tbr: f.tbr ?? null,
  };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/**
 * GET /health
 * Simple liveness probe used by Railway / Docker health checks.
 */
app.get("/health", (c) => {
  return c.json({ status: "ok", timestamp: new Date().toISOString() });
});

// ---------------------------------------------------------------------------

/**
 * GET /info?url=<youtube_url>
 *
 * Returns full video metadata plus the list of available download formats.
 *
 * Query params:
 *   url  (required) – Any URL supported by yt-dlp
 *
 * Response: VideoMetadata
 */
app.get("/info", async (c) => {
  const url = c.req.query("url");

  if (!url) {
    return c.json({ error: "Missing required query parameter: url" }, 400);
  }

  // Basic sanity-check – must look like a URL
  try {
    new URL(url);
  } catch {
    return c.json({ error: "Invalid URL supplied" }, 400);
  }

  try {
    const data = await runYtDlp([
      "--dump-json",
      "--no-playlist",
      url,
    ]);

    const formats: VideoFormat[] = (data.formats ?? []).map(normaliseFormat);

    const metadata: VideoMetadata = {
      id: data.id ?? "",
      title: data.title ?? "",
      duration: data.duration ?? 0,
      thumbnail: data.thumbnail ?? "",
      uploader: data.uploader ?? data.channel ?? "",
      upload_date: data.upload_date ?? "",
      formats,
    };

    return c.json(metadata);
  } catch (err: any) {
    console.error("[/info]", err.message);

    if (err.message?.includes("Video unavailable") || err.message?.includes("not available")) {
      return c.json({ error: "Video is unavailable or private" }, 404);
    }

    return c.json({ error: err.message ?? "Failed to retrieve video info" }, 500);
  }
});

// ---------------------------------------------------------------------------

/**
 * POST /search
 *
 * Searches YouTube and returns the top 5 results.
 *
 * Request body (JSON):
 *   { "query": "search term" }
 *
 * Response: SearchResult[]
 */
app.post("/search", async (c) => {
  let body: { query?: string };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Request body must be valid JSON" }, 400);
  }

  const { query } = body;

  if (!query || typeof query !== "string" || query.trim() === "") {
    return c.json({ error: "Missing or empty required field: query" }, 400);
  }

  try {
    // ytsearch5: fetches the top 5 results from YouTube search
    const data = await runYtDlp([
      "--dump-json",
      "--flat-playlist",
      "--no-warnings",
      `ytsearch5:${query.trim()}`,
    ]);

    // When --flat-playlist is used with a search, yt-dlp returns a playlist
    // object whose "entries" array holds the individual results.
    const entries: any[] = data.entries ?? (Array.isArray(data) ? data : [data]);

    const results: SearchResult[] = entries.slice(0, 5).map((entry: any) => ({
      id: entry.id ?? "",
      title: entry.title ?? "",
      duration: entry.duration ?? 0,
      thumbnail:
        entry.thumbnail ??
        (entry.thumbnails?.length
          ? entry.thumbnails[entry.thumbnails.length - 1].url
          : `https://i.ytimg.com/vi/${entry.id}/hqdefault.jpg`),
      uploader: entry.uploader ?? entry.channel ?? entry.uploader_id ?? "",
    }));

    return c.json(results);
  } catch (err: any) {
    console.error("[/search]", err.message);
    return c.json({ error: err.message ?? "Search failed" }, 500);
  }
});

// ---------------------------------------------------------------------------

/**
 * POST /download
 *
 * Resolves the direct download URL for a given video + format combination
 * and returns all available format options so the client can present a
 * quality picker.
 *
 * Request body (JSON):
 *   {
 *     "url":    "https://www.youtube.com/watch?v=...",
 *     "format": "best"   // optional, defaults to "best"
 *   }
 *
 * Response:
 *   {
 *     "id":          string,
 *     "title":       string,
 *     "thumbnail":   string,
 *     "duration":    number,
 *     "requestedUrl": string,   // resolved direct URL for the chosen format
 *     "format":      string,
 *     "ext":         string,
 *     "filesize":    number | null,
 *     "formats":     VideoFormat[]
 *   }
 */
app.post("/download", async (c) => {
  let body: { url?: string; format?: string };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Request body must be valid JSON" }, 400);
  }

  const { url, format = "best" } = body;

  if (!url || typeof url !== "string") {
    return c.json({ error: "Missing required field: url" }, 400);
  }

  try {
    new URL(url);
  } catch {
    return c.json({ error: "Invalid URL supplied" }, 400);
  }

  try {
    // Fetch full metadata including the resolved URL for the requested format
    const data = await runYtDlp([
      "--dump-json",
      "--no-playlist",
      "--format", format,
      url,
    ]);

    const formats: VideoFormat[] = (data.formats ?? []).map(normaliseFormat);

    // The top-level "url" field in the JSON output is the resolved direct URL
    // for the selected format.
    const requestedUrl: string =
      data.url ??
      data.requested_downloads?.[0]?.url ??
      "";

    return c.json({
      id: data.id ?? "",
      title: data.title ?? "",
      thumbnail: data.thumbnail ?? "",
      duration: data.duration ?? 0,
      requestedUrl,
      format: data.format ?? format,
      ext: data.ext ?? "",
      filesize: data.filesize ?? data.filesize_approx ?? null,
      formats,
    });
  } catch (err: any) {
    console.error("[/download]", err.message);

    if (err.message?.includes("Requested format is not available")) {
      return c.json(
        {
          error: "Requested format is not available for this video",
          hint: "Call GET /info?url=<url> to see available formats",
        },
        422
      );
    }

    if (err.message?.includes("Video unavailable") || err.message?.includes("not available")) {
      return c.json({ error: "Video is unavailable or private" }, 404);
    }

    return c.json({ error: err.message ?? "Failed to prepare download" }, 500);
  }
});

// ---------------------------------------------------------------------------
// 404 catch-all
// ---------------------------------------------------------------------------

app.notFound((c) => {
  return c.json(
    {
      error: "Not found",
      availableEndpoints: [
        "GET  /health",
        "GET  /info?url=<youtube_url>",
        "POST /search  { query }",
        "POST /download { url, format? }",
      ],
    },
    404
  );
});

// ---------------------------------------------------------------------------
// Start server
// ---------------------------------------------------------------------------

const PORT = Number(process.env.PORT ?? 3000);

export default {
  port: PORT,
  fetch: app.fetch,
};

console.log(`🚀 yt-dlp backend listening on port ${PORT}`);
