/**
 * yt-dlp Backend API
 *
 * A Hono-based REST API that wraps yt-dlp to provide video metadata,
 * search, and download preparation for a Flutter client application.
 *
 * Endpoints:
 *   GET  /health          – Liveness probe
 *   GET  /info?url=<url>  – Fetch video metadata + available formats
 *   POST /search          – Search YouTube and return top 5 results
 *   POST /download        – Resolve a download URL for a given format
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import YTDlpWrap from "yt-dlp-wrap";

// ---------------------------------------------------------------------------
// Initialisation
// ---------------------------------------------------------------------------

const app = new Hono();
const ytDlp = new YTDlpWrap();

// ---------------------------------------------------------------------------
// Global middleware
// ---------------------------------------------------------------------------

/** Allow Flutter app (or any origin) to call this API. */
app.use("*", cors());

/** Structured request logging to stdout. */
app.use("*", logger());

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

interface VideoInfo {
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
// Helper utilities
// ---------------------------------------------------------------------------

/**
 * Derive a human-readable quality label from a yt-dlp format object.
 * Falls back to the raw format note when available.
 */
function resolveQualityLabel(fmt: Record<string, unknown>): string {
  if (fmt.format_note && typeof fmt.format_note === "string") {
    return fmt.format_note;
  }
  if (fmt.height && typeof fmt.height === "number") {
    return `${fmt.height}p`;
  }
  if (fmt.abr && typeof fmt.abr === "number") {
    return `${fmt.abr}kbps audio`;
  }
  return "unknown";
}

/**
 * Run yt-dlp with the supplied arguments and return the parsed JSON output.
 * Throws a typed Error so callers can surface a meaningful HTTP response.
 */
async function runYtDlp<T = unknown>(args: string[]): Promise<T> {
  try {
    const raw = await ytDlp.execPromise(args);
    return JSON.parse(raw) as T;
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "yt-dlp execution failed";
    throw new Error(message);
  }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/**
 * GET /health
 *
 * Simple liveness probe used by Railway / Docker health checks.
 *
 * Response 200:
 *   { status: "ok", timestamp: "<ISO-8601>" }
 */
app.get("/health", (c) => {
  return c.json({ status: "ok", timestamp: new Date().toISOString() });
});

// ---------------------------------------------------------------------------

/**
 * GET /info?url=<youtube_url>
 *
 * Fetches full metadata for a single video URL, including all available
 * download formats so the Flutter client can present format options.
 *
 * Query params:
 *   url  (required) – Any URL supported by yt-dlp (YouTube, Vimeo, etc.)
 *
 * Response 200:
 *   {
 *     id, title, duration, thumbnail, uploader, upload_date,
 *     formats: [{ format_id, ext, quality, filesize, resolution, fps,
 *                 vcodec, acodec, tbr }]
 *   }
 *
 * Response 400: missing / invalid URL
 * Response 500: yt-dlp error
 */
app.get("/info", async (c) => {
  const url = c.req.query("url");

  if (!url || url.trim() === "") {
    return c.json(
      { error: "Missing required query parameter: url" },
      400
    );
  }

  // Basic sanity-check – must look like a URL.
  try {
    new URL(url);
  } catch {
    return c.json({ error: "Invalid URL provided" }, 400);
  }

  try {
    // --dump-single-json returns all metadata as one JSON blob.
    const info = await runYtDlp<Record<string, unknown>>([
      "--dump-single-json",
      "--no-playlist",
      url,
    ]);

    // Normalise the formats array into a clean, typed structure.
    const rawFormats = Array.isArray(info.formats)
      ? (info.formats as Record<string, unknown>[])
      : [];

    const formats: VideoFormat[] = rawFormats.map((fmt) => ({
      format_id: String(fmt.format_id ?? ""),
      ext: String(fmt.ext ?? ""),
      quality: resolveQualityLabel(fmt),
      filesize:
        typeof fmt.filesize === "number"
          ? fmt.filesize
          : typeof fmt.filesize_approx === "number"
          ? (fmt.filesize_approx as number)
          : null,
      resolution:
        typeof fmt.resolution === "string" ? fmt.resolution : undefined,
      fps: typeof fmt.fps === "number" ? fmt.fps : null,
      vcodec: typeof fmt.vcodec === "string" ? fmt.vcodec : undefined,
      acodec: typeof fmt.acodec === "string" ? fmt.acodec : undefined,
      tbr: typeof fmt.tbr === "number" ? fmt.tbr : null,
    }));

    const response: VideoInfo = {
      id: String(info.id ?? ""),
      title: String(info.title ?? ""),
      duration: typeof info.duration === "number" ? info.duration : 0,
      thumbnail: String(info.thumbnail ?? ""),
      uploader: String(info.uploader ?? info.channel ?? ""),
      upload_date: String(info.upload_date ?? ""),
      formats,
    };

    return c.json(response);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to fetch video info";
    console.error("[/info] Error:", message);
    return c.json({ error: message }, 500);
  }
});

// ---------------------------------------------------------------------------

/**
 * POST /search
 *
 * Searches YouTube and returns the top 5 results with lightweight metadata.
 * Uses yt-dlp's built-in ytsearch: prefix so no API key is required.
 *
 * Request body (JSON):
 *   { query: "search term" }
 *
 * Response 200:
 *   { results: [{ id, title, duration, thumbnail, uploader }] }
 *
 * Response 400: missing / empty query
 * Response 500: yt-dlp error
 */
app.post("/search", async (c) => {
  let body: { query?: string };

  try {
    body = await c.req.json<{ query?: string }>();
  } catch {
    return c.json({ error: "Request body must be valid JSON" }, 400);
  }

  const query = body?.query?.trim();

  if (!query) {
    return c.json(
      { error: "Missing required field in request body: query" },
      400
    );
  }

  try {
    // ytsearch5: fetches the top 5 results without downloading anything.
    const info = await runYtDlp<Record<string, unknown>>([
      "--dump-single-json",
      "--no-playlist",
      "--flat-playlist",
      `ytsearch5:${query}`,
    ]);

    const entries = Array.isArray(info.entries)
      ? (info.entries as Record<string, unknown>[])
      : [];

    const results: SearchResult[] = entries.map((entry) => ({
      id: String(entry.id ?? ""),
      title: String(entry.title ?? ""),
      duration:
        typeof entry.duration === "number" ? entry.duration : 0,
      thumbnail:
        typeof entry.thumbnail === "string"
          ? entry.thumbnail
          : `https://i.ytimg.com/vi/${entry.id}/hqdefault.jpg`,
      uploader: String(
        entry.uploader ?? entry.channel ?? entry.uploader_id ?? ""
      ),
    }));

    return c.json({ results });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Search failed";
    console.error("[/search] Error:", message);
    return c.json({ error: message }, 500);
  }
});

// ---------------------------------------------------------------------------

/**
 * POST /download
 *
 * Resolves the direct download URL for a given video + format combination.
 * The Flutter client can use the returned URL to stream or download the file
 * directly without routing the binary data through this server.
 *
 * Request body (JSON):
 *   {
 *     url:    "https://www.youtube.com/watch?v=...",
 *     format: "best"   // any yt-dlp format selector, defaults to "best"
 *   }
 *
 * Response 200:
 *   {
 *     id, title, duration, thumbnail, uploader,
 *     selected_format: { format_id, ext, quality, filesize },
 *     download_url: "<direct CDN URL>",
 *     all_formats:  [{ format_id, ext, quality, filesize }]
 *   }
 *
 * Response 400: missing URL or invalid JSON
 * Response 500: yt-dlp error
 */
app.post("/download", async (c) => {
  let body: { url?: string; format?: string };

  try {
    body = await c.req.json<{ url?: string; format?: string }>();
  } catch {
    return c.json({ error: "Request body must be valid JSON" }, 400);
  }

  const url = body?.url?.trim();
  const format = body?.format?.trim() || "best";

  if (!url) {
    return c.json(
      { error: "Missing required field in request body: url" },
      400
    );
  }

  try {
    new URL(url);
  } catch {
    return c.json({ error: "Invalid URL provided" }, 400);
  }

  try {
    // Fetch full metadata including the resolved direct URL for the
    // requested format.
    const info = await runYtDlp<Record<string, unknown>>([
      "--dump-single-json",
      "--no-playlist",
      "--format",
      format,
      url,
    ]);

    // Build the full formats list for the client to offer alternatives.
    const rawFormats = Array.isArray(info.formats)
      ? (info.formats as Record<string, unknown>[])
      : [];

    const allFormats: VideoFormat[] = rawFormats.map((fmt) => ({
      format_id: String(fmt.format_id ?? ""),
      ext: String(fmt.ext ?? ""),
      quality: resolveQualityLabel(fmt),
      filesize:
        typeof fmt.filesize === "number"
          ? fmt.filesize
          : typeof fmt.filesize_approx === "number"
          ? (fmt.filesize_approx as number)
          : null,
    }));

    // The top-level `url` field in the JSON output is the direct CDN link
    // for the selected format.
    const downloadUrl =
      typeof info.url === "string"
        ? info.url
        : // Fallback: find the matching format entry's URL.
          (() => {
            const match = rawFormats.find(
              (f) => f.format_id === info.format_id
            );
            return typeof match?.url === "string" ? match.url : null;
          })();

    // Describe the format that was actually selected.
    const selectedFormatRaw = rawFormats.find(
      (f) => f.format_id === info.format_id
    );

    const selectedFormat: VideoFormat = selectedFormatRaw
      ? {
          format_id: String(selectedFormatRaw.format_id ?? ""),
          ext: String(selectedFormatRaw.ext ?? ""),
          quality: resolveQualityLabel(selectedFormatRaw),
          filesize:
            typeof selectedFormatRaw.filesize === "number"
              ? selectedFormatRaw.filesize
              : typeof selectedFormatRaw.filesize_approx === "number"
              ? (selectedFormatRaw.filesize_approx as number)
              : null,
        }
      : {
          format_id: String(info.format_id ?? format),
          ext: String(info.ext ?? ""),
          quality: format,
          filesize: null,
        };

    return c.json({
      id: String(info.id ?? ""),
      title: String(info.title ?? ""),
      duration: typeof info.duration === "number" ? info.duration : 0,
      thumbnail: String(info.thumbnail ?? ""),
      uploader: String(info.uploader ?? info.channel ?? ""),
      selected_format: selectedFormat,
      download_url: downloadUrl,
      all_formats: allFormats,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to prepare download";
    console.error("[/download] Error:", message);
    return c.json({ error: message }, 500);
  }
});

// ---------------------------------------------------------------------------
// 404 catch-all
// ---------------------------------------------------------------------------

app.notFound((c) => {
  return c.json(
    {
      error: "Not found",
      available_endpoints: [
        "GET  /health",
        "GET  /info?url=<url>",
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

const PORT = Number(process.env.PORT) || 3000;

console.log(`🚀 yt-dlp backend listening on port ${PORT}`);

export default {
  port: PORT,
  fetch: app.fetch,
};
