// api/streams.js — FanCode-only event feed for Vercel serverless functions
// Reads the exact source selected by the project owner.
const FEED_URL =
  "https://raw.githubusercontent.com/kajju027/Fancode-Events-Json/main/fancode.json";

const REQUEST_TIMEOUT_MS = 12_000;
const STREAM_HOSTS = ["fancode.com"];
const IMAGE_HOSTS = ["fancode.com"];

function clean(value, fallback = "") {
  if (typeof value !== "string" && typeof value !== "number") {
    return fallback;
  }
  return String(value).trim().slice(0, 500) || fallback;
}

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

    if (
      requireM3u8 &&
      !url.pathname.toLowerCase().endsWith(".m3u8")
    ) {
      return null;
    }

    return url.href;
  } catch {
    return null;
  }
}

function safeStreamUrl(value) {
  return safeHttpsUrl(value, STREAM_HOSTS, true);
}

function safeImage(value) {
  return safeHttpsUrl(value, IMAGE_HOSTS);
}

function collectStreamUrls(value, output = []) {
  if (typeof value === "string") {
    const url = safeStreamUrl(value);
    if (url && !output.includes(url)) output.push(url);
    return output;
  }

  if (Array.isArray(value)) {
    for (const item of value) collectStreamUrls(item, output);
    return output;
  }

  if (value && typeof value === "object") {
    for (const item of Object.values(value)) {
      collectStreamUrls(item, output);
    }
  }

  return output;
}

function getAutoStreamUrls(autoStreams) {
  const urls = [];
  const qualities = ["1080p", "720p", "540p", "480p", "360p", "240p"];

  if (!autoStreams || typeof autoStreams !== "object") return urls;

  for (const languageData of Object.values(autoStreams)) {
    const streams = languageData?.streams;
    if (!streams || typeof streams !== "object") continue;

    for (const quality of qualities) {
      const url = safeStreamUrl(streams[quality]);
      if (url && !urls.includes(url)) urls.push(url);
    }

    for (const value of Object.values(streams)) {
      const url = safeStreamUrl(value);
      if (url && !urls.includes(url)) urls.push(url);
    }
  }

  return urls;
}

function normalizeMatch(item) {
  if (!item || typeof item !== "object") return null;

  const matchId = clean(item.match_id);
  if (!/^\d+$/.test(matchId)) return null;

  const sourceStatus = clean(item.status).toUpperCase();
  if (sourceStatus !== "LIVE" && sourceStatus !== "UPCOMING") {
    return null;
  }

  const streams = item.streams && typeof item.streams === "object"
    ? item.streams
    : {};

  const streamUrls = [
    ...new Set([
      safeStreamUrl(streams.primary),
      safeStreamUrl(streams.fancode_cdn),
      safeStreamUrl(streams.fancode_bd_cdn),
      safeStreamUrl(streams.fancode_np_cdn),
      safeStreamUrl(streams.fancode_lk_cdn),
      ...collectStreamUrls(streams.backup),
      ...getAutoStreamUrls(item.auto_streams),
    ].filter(Boolean)),
  ];

  // The feed's status is authoritative. Do not demote a LIVE event merely
  // because its stream URL is temporarily missing or marked unavailable.
  const status = sourceStatus;

  return {
    id: `fancode-${matchId}`,
    matchId,
    provider: "FanCode",
    category: clean(item.category || item.event_category, "Other"),
    title: clean(item.title || item.match_name, "Sports event"),
    tournament: clean(item.tournament || item.event_name),
    matchName: clean(item.match_name),
    team1: clean(item.team_1),
    team2: clean(item.team_2),
    status,
    sourceStatus,
    startTime: clean(item.startTime),
    language: clean(item.language),
    poster: safeImage(item.image || item.src),
    providerUrl: streamUrls[0] || null,
    playbackAvailable: streamUrls.length > 0,
    streamUrls,
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  // The browser polls every 30 seconds. Disable intermediary caching so
  // each poll can observe the latest published source JSON.
  res.setHeader(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0"
  );
  res.setHeader("CDN-Cache-Control", "no-store");
  res.setHeader("Vercel-CDN-Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

  try {
    const response = await fetch(FEED_URL, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-cache",
      },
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

    const liveCount = matches.filter(
      (match) => match.status === "LIVE"
    ).length;
    const upcomingCount = matches.length - liveCount;

    return res.status(200).json({
      status: "success",
      provider: "FanCode",
      source: FEED_URL,
      sourceUpdatedAt: clean(feed.updatedAt || feed["last update time"]) || null,
      generatedAt: new Date().toISOString(),
      refreshIntervalSeconds: 30,
      totalCount: matches.length,
      count: matches.length,
      liveCount,
      upcomingCount,
      sourceCounts: {
        total: Number.isFinite(Number(feed.total_matches))
          ? Number(feed.total_matches)
          : matches.length,
        live: Number.isFinite(Number(feed.live_matches))
          ? Number(feed.live_matches)
          : liveCount,
        upcoming: Number.isFinite(Number(feed.upcoming_matches))
          ? Number(feed.upcoming_matches)
          : upcomingCount,
      },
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
      detail:
        process.env.NODE_ENV === "development"
          ? String(error && error.message ? error.message : error)
          : undefined,
    });
  } finally {
    clearTimeout(timeout);
  }
}
