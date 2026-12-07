// api/streams.js — FanCode-only event feed for Vercel serverless functions
// Source selected by the project owner.
const FEED_URL =
  "https://raw.githubusercontent.com/kajju027/Fancode-Events-Json/main/fancode.json";

const REQUEST_TIMEOUT_MS = 12_000;
const STREAM_HOSTS = ["fancode.com"];
const IMAGE_HOSTS = ["fancode.com"];
const QUALITY_ORDER = ["2160p", "1440p", "1080p", "720p", "540p", "480p", "360p", "240p"];

function clean(value, fallback = "") {
  if (typeof value !== "string" && typeof value !== "number") return fallback;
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
    if (requireM3u8 && !url.pathname.toLowerCase().endsWith(".m3u8")) return null;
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

function qualityFromUrl(url) {
  if (!url) return "Auto";
  try {
    const pathname = new URL(url).pathname;
    const match = pathname.match(/(?:^|\/)(2160p|1440p|1080p|720p|540p|480p|360p|240p)\.m3u8$/i);
    return match ? match[1].toLowerCase() : "Auto";
  } catch {
    return "Auto";
  }
}

function buildStreamOptions(item) {
  const options = [];
  const seenUrls = new Set();

  function add(value, qualityHint, language = "", source = "FanCode") {
    const url = safeStreamUrl(value);
    if (!url || seenUrls.has(url)) return;

    seenUrls.add(url);
    const quality = qualityHint || qualityFromUrl(url);
    const languageLabel = language && language.toUpperCase() !== "ENGLISH"
      ? ` · ${language}`
      : "";

    options.push({
      quality,
      language: language || "",
      source,
      label: quality === "Auto"
        ? `Auto${languageLabel}`
        : `${quality}${languageLabel}`,
      url,
    });
  }

  const streams = item.streams && typeof item.streams === "object"
    ? item.streams
    : {};

  add(streams.primary, qualityFromUrl(streams.primary), item.language, "Primary");
  add(streams.fancode_cdn, "Auto", item.language, "FanCode CDN");
  add(streams.fancode_bd_cdn, "Auto", item.language, "Bangladesh CDN");
  add(streams.fancode_np_cdn, "Auto", item.language, "Nepal CDN");
  add(streams.fancode_lk_cdn, "Auto", item.language, "Sri Lanka CDN");

  function collectBackup(value, path = "Backup") {
    if (typeof value === "string") {
      add(value, qualityFromUrl(value), item.language, path);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((entry, index) => collectBackup(entry, `${path} ${index + 1}`));
      return;
    }
    if (value && typeof value === "object") {
      for (const [key, entry] of Object.entries(value)) {
        collectBackup(entry, `${path} · ${key}`);
      }
    }
  }

  collectBackup(streams.backup);

  const autoStreams = item.auto_streams && typeof item.auto_streams === "object"
    ? item.auto_streams
    : {};

  for (const [language, languageData] of Object.entries(autoStreams)) {
    const qualityMap = languageData?.streams;
    if (!qualityMap || typeof qualityMap !== "object") continue;

    for (const quality of QUALITY_ORDER) {
      add(qualityMap[quality], quality, language, "Auto quality");
    }

    // Retain additional source-provided resolutions without inventing URLs.
    for (const [quality, value] of Object.entries(qualityMap)) {
      if (!QUALITY_ORDER.includes(String(quality).toLowerCase())) {
        add(value, qualityFromUrl(value), language, "Auto quality");
      }
    }
  }

  options.sort((a, b) => {
    const aIndex = QUALITY_ORDER.indexOf(a.quality);
    const bIndex = QUALITY_ORDER.indexOf(b.quality);
    const aRank = aIndex === -1 ? QUALITY_ORDER.length : aIndex;
    const bRank = bIndex === -1 ? QUALITY_ORDER.length : bIndex;
    return aRank - bRank;
  });

  return options;
}

function normalizeMatch(item) {
  if (!item || typeof item !== "object") return null;

  const matchId = clean(item.match_id);
  if (!/^\\d+$/.test(matchId)) return null;

  const sourceStatus = clean(item.status).toUpperCase();
  if (sourceStatus !== "LIVE" && sourceStatus !== "UPCOMING") return null;

  const streamOptions = buildStreamOptions(item);
  const streamUrls = streamOptions.map((option) => option.url);

  // The source's LIVE/UPCOMING field is authoritative.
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
    status: sourceStatus,
    sourceStatus,
    startTime: clean(item.startTime),
    language: clean(item.language),
    poster: safeImage(item.image || item.src),
    providerUrl: streamOptions[0]?.url || null,
    playbackAvailable: streamOptions.length > 0,
    streamUrls,
    streamOptions,
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  res.setHeader(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0"
  );
  res.setHeader("CDN-Cache-Control", "no-store");
  res.setHeader("Vercel-CDN-Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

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

    const liveCount = matches.filter((match) => match.status === "LIVE").length;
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
        total: Number.isFinite(Number(feed.total_matches)) ? Number(feed.total_matches) : matches.length,
        live: Number.isFinite(Number(feed.live_matches)) ? Number(feed.live_matches) : liveCount,
        upcoming: Number.isFinite(Number(feed.upcoming_matches)) ? Number(feed.upcoming_matches) : upcomingCount,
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
      detail: process.env.NODE_ENV === "development"
        ? String(error && error.message ? error.message : error)
        : undefined,
    });
  } finally {
    clearTimeout(timeout);
  }
}
