// api/streams.js — FanCode-only event feed for Vercel serverless functions
// Source: https://raw.githubusercontent.com/drmlive/fancode-live-events/main/fancode.json

const FEED_URL =
  "https://raw.githubusercontent.com/drmlive/fancode-live-events/main/fancode.json";

const REQUEST_TIMEOUT_MS = 12_000;

function isAllowedHost(hostname, allowedHosts) {
  const host = String(hostname || "").toLowerCase();
  return allowedHosts.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );
}

function safeHttpsUrl(value, allowedHosts, requireM3u8 = false) {
  if (typeof value !== "string" || !value.trim()) return null;

  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:") return null;
    if (!isAllowedHost(url.hostname, allowedHosts)) return null;
    if (requireM3u8 && !url.pathname.toLowerCase().endsWith(".m3u8")) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

function safeStreamUrl(value) {
  return safeHttpsUrl(
    value,
    ["dai.fancode.com", "dai.google.com", "cloudfront.net"],
    true
  );
}

function safeImage(value) {
  return safeHttpsUrl(value, ["fancode.com"]);
}

function normalizeMatch(item) {
  if (!item || typeof item !== "object") return null;

  const matchId = String(item.match_id ?? "").trim();
  if (!/^\d+$/.test(matchId)) return null;

  const sourceStatus = String(item.status ?? "").trim().toUpperCase();
  if (sourceStatus !== "LIVE" && sourceStatus !== "UPCOMING") return null;

  const daiUrl = safeStreamUrl(item.dai_url);
  const adfreeUrl = safeStreamUrl(item.adfree_url);
  const playbackUrl = adfreeUrl || daiUrl;
  const playbackAvailable = Boolean(playbackUrl);

  // Promote an event only when the feed says LIVE and supplies a valid HLS URL.
  // LIVE records without a URL remain visible as UPCOMING until the feed
  // supplies the playback URL. No URL is guessed or constructed.
  const status = sourceStatus === "LIVE" && playbackAvailable
    ? "LIVE"
    : "UPCOMING";

  return {
    id: `fancode-${matchId}`,
    matchId,
    provider: "FanCode",
    category: String(item.event_category || "Other"),
    title: String(item.title || item.match_name || "Sports event"),
    tournament: String(item.event_name || ""),
    matchName: String(item.match_name || ""),
    team1: String(item.team_1 || ""),
    team2: String(item.team_2 || ""),
    status,
    sourceStatus,
    startTime: String(item.startTime || ""),
    poster: safeImage(item.src),
    providerUrl: playbackUrl,
    daiUrl,
    adfreeUrl,
    playbackAvailable,
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Brief edge caching lets new source status/URL changes appear quickly.
  res.setHeader(
    "Cache-Control",
    "public, s-maxage=15, stale-while-revalidate=30"
  );
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(FEED_URL, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`FanCode source returned HTTP ${response.status}`);
    }

    const feed = await response.json();
    if (!feed || !Array.isArray(feed.matches)) {
      throw new Error("FanCode source response has an unexpected format");
    }

    const matches = feed.matches
      .map(normalizeMatch)
      .filter(Boolean)
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "LIVE" ? -1 : 1;
        return a.startTime.localeCompare(b.startTime);
      });

    const liveCount = matches.filter((match) => match.status === "LIVE").length;
    const upcomingCount = matches.length - liveCount;

    return res.status(200).json({
      status: "success",
      provider: "FanCode",
      source: FEED_URL,
      sourceUpdatedAt: String(feed["last update time"] || ""),
      generatedAt: new Date().toISOString(),
      pollingHintSeconds: 30,
      totalCount: matches.length,
      count: matches.length,
      liveCount,
      upcomingCount,
      matches,
    });
  } catch (error) {
    const timedOut = error && error.name === "AbortError";
    console.error("[FanCode API] Source error:", error);

    return res.status(502).json({
      status: "error",
      provider: "FanCode",
      message: timedOut
        ? "FanCode source request timed out"
        : "Unable to load the FanCode source",
      detail: process.env.NODE_ENV === "development"
        ? String(error && error.message ? error.message : error)
        : undefined,
    });
  } finally {
    clearTimeout(timeout);
  }
}
