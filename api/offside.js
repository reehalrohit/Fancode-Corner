// api/offside.js — Offside public match API adapter for Vercel.
const FEED_URL = "https://offside.st/api/v1/public/matches";
const OFFSIDE_HOST = "offside.st";
const CACHE_TTL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 12_000;

// Warm Vercel function instances reuse this cache between requests.
// The upstream ETag and Retry-After headers are respected.
let cache = {
  fetchedAt: 0, etag: null, data: null, retryUntil: 0, retryMessage: "", inFlight: null,
};

function clean(value, fallback = "") {
  if (typeof value !== "string" && typeof value !== "number") return fallback;
  return String(value).trim().slice(0, 300) || fallback;
}

function safeSlug(value) {
  const slug = clean(value).toLowerCase();
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? slug : "";
}

function safeOffsideUrl(value, pathPrefix = "") {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== OFFSIDE_HOST) return null;
    if (url.username || url.password || (pathPrefix && !url.pathname.startsWith(pathPrefix))) return null;
    return url.href;
  } catch { return null; }
}

function safeImageUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}

function parseRetryAfter(value, now = Date.now()) {
  if (!value) return now + CACHE_TTL_MS;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return now + Math.max(1, seconds) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) && date > now ? date : now + CACHE_TTL_MS;
}

function titleCase(value) {
  return clean(value, "Other").replace(/\b[a-z]/g, letter => letter.toUpperCase());
}

function normalizeSource(source) {
  if (!source || typeof source !== "object") return null;
  const number = Number(source.number);
  const embedUrl = safeOffsideUrl(source.embed_url, "/embed/");
  if (!Number.isInteger(number) || number < 1 || number > 20 || !embedUrl) return null;
  return { id: String(number), number, name: clean(source.name, "Source " + number), embedUrl };
}

function normalizeMatch(match) {
  if (!match || typeof match !== "object") return null;
  const slug = safeSlug(match.slug);
  if (!slug) return null;

  const sourceStatus = clean(match.status).toLowerCase();
  if (sourceStatus !== "live" && sourceStatus !== "upcoming") return null;
  const status = sourceStatus === "live" ? "LIVE" : "UPCOMING";
  const sources = Array.isArray(match.sources) ? match.sources.map(normalizeSource).filter(Boolean) : [];
  const primaryEmbed = safeOffsideUrl(match.embed_url, "/embed/");
  const channels = sources.length ? sources :
    primaryEmbed && match.has_stream === true
      ? [{ id: "1", number: 1, name: "Main", embedUrl: primaryEmbed }] : [];

  const startsAt = clean(match.starts_at);
  const kickoffDate = startsAt ? Date.parse(startsAt) : NaN;
  const kickoff = Number.isFinite(kickoffDate) ? Math.floor(kickoffDate / 1000) : null;
  const home = clean(match.home);
  const away = clean(match.away);
  const playbackAvailable = match.has_stream === true && channels.length > 0;

  return {
    id: "offside-" + slug,
    matchId: slug,
    slug,
    provider: "Offside",
    category: titleCase(match.sport),
    title: clean(match.title, home && away ? home + " vs " + away : "Sports event"),
    tournament: clean(match.league),
    team1: home,
    team2: away,
    status,
    sourceStatus,
    kickoff,
    startTime: Number.isFinite(kickoffDate) ? new Date(kickoffDate).toISOString() : "",
    liveUntil: clean(match.live_until),
    homeBadge: safeImageUrl(match.home_logo),
    awayBadge: safeImageUrl(match.away_logo),
    poster: safeImageUrl(match.poster),
    channels,
    channelCount: channels.length,
    pageUrl: safeOffsideUrl(match.page_url, "/live/") || "https://offside.st/",
    embedUrl: primaryEmbed || channels[0]?.embedUrl || null,
    playbackAvailable,
  };
}

async function getFeed() {
  const now = Date.now();
  if (cache.data && now - cache.fetchedAt < CACHE_TTL_MS) {
    return { data: cache.data, stale: false, message: "" };
  }
  if (cache.retryUntil > now) {
    if (cache.data) return {
      data: cache.data, stale: true,
      message: cache.retryMessage || "Serving the last good Offside response during the retry window.",
    };
    throw new Error(cache.retryMessage || "Offside is temporarily rate-limiting requests.");
  }
  if (cache.inFlight) return cache.inFlight;

  cache.inFlight = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const headers = { Accept: "application/json" };
      if (cache.etag) headers["If-None-Match"] = cache.etag;
      const response = await fetch(FEED_URL, {
        method: "GET", headers, signal: controller.signal, cache: "no-store",
      });

      if (response.status === 304 && cache.data) {
        cache.fetchedAt = Date.now();
        cache.retryUntil = 0;
        cache.retryMessage = "";
        return { data: cache.data, stale: false, message: "" };
      }

      if (response.status === 429 || response.status === 503) {
        const retryUntil = parseRetryAfter(response.headers.get("retry-after"));
        cache.retryUntil = retryUntil;
        cache.retryMessage = "Offside returned HTTP " + response.status +
          "; retrying after " + new Date(retryUntil).toISOString() + ".";
        if (cache.data) return { data: cache.data, stale: true, message: cache.retryMessage };
        throw new Error(cache.retryMessage);
      }

      if (!response.ok) {
        cache.retryUntil = Date.now() + CACHE_TTL_MS;
        cache.retryMessage = "Offside returned HTTP " + response.status + ".";
        if (cache.data) return { data: cache.data, stale: true, message: cache.retryMessage };
        throw new Error(cache.retryMessage);
      }

      const payload = await response.json();
      if (!payload || !Array.isArray(payload.matches)) {
        cache.retryUntil = Date.now() + CACHE_TTL_MS;
        cache.retryMessage = "Offside response did not contain a matches array.";
        if (cache.data) return { data: cache.data, stale: true, message: cache.retryMessage };
        throw new Error(cache.retryMessage);
      }

      cache.data = payload;
      cache.etag = response.headers.get("etag") || cache.etag;
      cache.fetchedAt = Date.now();
      cache.retryUntil = 0;
      cache.retryMessage = "";
      return { data: payload, stale: false, message: "" };
    } catch (error) {
      if (cache.data) {
        cache.retryUntil = Math.max(cache.retryUntil, Date.now() + CACHE_TTL_MS);
        cache.retryMessage = cache.retryMessage ||
          (error && error.name === "AbortError"
            ? "Offside request timed out; serving the last good response."
            : "Offside could not be reached; serving the last good response.");
        return { data: cache.data, stale: true, message: cache.retryMessage };
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      cache.inFlight = null;
    }
  })();
  return cache.inFlight;
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ status: "error", provider: "Offside", message: "Method not allowed" });
  }

  res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
  res.setHeader("CDN-Cache-Control", "max-age=30");
  res.setHeader("Vercel-CDN-Cache-Control", "max-age=30");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");

  try {
    const result = await getFeed();
    const matches = result.data.matches.map(normalizeMatch).filter(Boolean).sort((a, b) => {
      const rank = { LIVE: 0, UPCOMING: 1 };
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return (a.kickoff || 0) - (b.kickoff || 0);
    });
    const liveCount = matches.filter(match => match.status === "LIVE").length;
    const upcomingCount = matches.filter(match => match.status === "UPCOMING").length;
    const playableCount = matches.filter(match => match.playbackAvailable).length;

    return res.status(200).json({
      status: "success",
      provider: "Offside",
      source: FEED_URL,
      sourceStatus: result.stale ? "stale" : "connected",
      sourceMessage: result.message || null,
      sourceUpdatedAt: clean(result.data.updated_at) || null,
      generatedAt: new Date().toISOString(),
      refreshIntervalSeconds: 60,
      count: matches.length,
      totalCount: matches.length,
      liveCount,
      upcomingCount,
      playableCount,
      matches,
    });
  } catch (error) {
    const timedOut = error && error.name === "AbortError";
    console.error("[Offside API] Source error:", error);
    return res.status(502).json({
      status: "error",
      provider: "Offside",
      message: timedOut ? "Offside schedule request timed out" :
        clean(error && error.message, "Unable to load the Offside schedule"),
    });
  }
}
