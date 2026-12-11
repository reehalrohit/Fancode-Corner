// api/streams.js — Matchora sports schedule adapter for Vercel.
const FEED_URL = "https://matchora.st/api/v1/schedule?watchable=1";
const BASE_URL = "https://matchora.st";
const ALLOWED_HOSTS = new Set(["matchora.st", "matchora.pro", "matchora.link", "es.matchora.pro"]);
const REQUEST_TIMEOUT_MS = 12_000;

function clean(value, fallback = "") {
  if (typeof value !== "string" && typeof value !== "number") return fallback;
  return String(value).trim().slice(0, 300) || fallback;
}

function safeId(value) {
  const id = clean(value);
  return /^[A-Za-z0-9_-]{1,80}$/.test(id) ? id : "";
}

function safeMatchoraUrl(value, pathPrefix = "") {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const allowedHost = [...ALLOWED_HOSTS].some(domain => host === domain || host.endsWith("." + domain));
    if (url.protocol !== "https:" || !allowedHost) return null;
    if (pathPrefix && !url.pathname.startsWith(pathPrefix)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function normalizeChannel(channel) {
  if (!channel || typeof channel !== "object") return null;
  const id = safeId(channel.id);
  if (!id) return null;
  return {
    id,
    name: clean(channel.name, "Sports channel"),
    country: clean(channel.country),
    quality: clean(channel.quality),
    language: clean(channel.lang || channel.language),
    embedUrl: safeMatchoraUrl(channel.embed_url, "/embed/channel/"),
    watching: Number.isFinite(Number(channel.watching)) ? Number(channel.watching) : 0,
    playing: channel.playing === true,
    dead: channel.dead === true,
  };
}

function normalizeEvent(event) {
  if (!event || typeof event !== "object") return null;
  const id = safeId(event.id);
  if (!id) return null;

  const channels = Array.isArray(event.channels)
    ? event.channels.map(normalizeChannel).filter(channel => channel && !channel.dead)
    : [];
  if (!channels.length) return null;

  const sourceStatus = clean(event.status).toUpperCase();
  const finished = event.finished === true ||
    ["FT", "AET", "PEN", "FINISHED", "ENDED"].includes(sourceStatus);
  const live = !finished && (
    event.live === true || ["LIVE", "BT", "HT", "INPLAY", "IN_PLAY"].includes(sourceStatus)
  );
  const status = finished ? "COMPLETED" : live ? "LIVE" : "UPCOMING";
  const kickoffValue = Number(event.kickoff);
  const kickoff = Number.isFinite(kickoffValue) && kickoffValue > 0 ? kickoffValue : null;
  const home = clean(event.home);
  const away = clean(event.away);

  return {
    id: "matchora-" + id,
    matchId: id,
    provider: "Matchora",
    category: clean(event.sport, "Other"),
    title: home && away ? home + " vs " + away : clean(event.title || event.league, "Sports event"),
    tournament: clean(event.league),
    team1: home,
    team2: away,
    status,
    sourceStatus,
    kickoff,
    startTime: kickoff ? new Date(kickoff * 1000).toISOString() : "",
    minute: clean(event.minute),
    score: clean(event.score),
    watching: Number.isFinite(Number(event.watching)) ? Number(event.watching) : 0,
    channelCount: channels.length,
    homeBadge: safeMatchoraUrl(event.home_badge, "/img"),
    awayBadge: safeMatchoraUrl(event.away_badge, "/img"),
    leagueBadge: safeMatchoraUrl(event.league_badge, "/img"),
    channels,
    pageUrl: safeMatchoraUrl(event.page_url, "/match/") || BASE_URL + "/",
    // Matchora's documented iframe endpoint; no raw media URL is generated or exposed.
    embedUrl: safeMatchoraUrl(event.embed_url, "/embed/match/") ||
      BASE_URL + "/embed/match/" + encodeURIComponent(id),
    playbackAvailable: true,
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
  res.setHeader("CDN-Cache-Control", "max-age=30");
  res.setHeader("Vercel-CDN-Cache-Control", "max-age=30");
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
    if (!response.ok) throw new Error("Matchora returned HTTP " + response.status);

    const feed = await response.json();
    if (!feed || !Array.isArray(feed.events)) {
      throw new Error("Matchora response did not contain an events array");
    }

    const matches = feed.events.map(normalizeEvent).filter(Boolean).sort((a, b) => {
      const rank = { LIVE: 0, UPCOMING: 1, COMPLETED: 2 };
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return (a.kickoff || 0) - (b.kickoff || 0);
    });

    const liveCount = matches.filter(match => match.status === "LIVE").length;
    const upcomingCount = matches.filter(match => match.status === "UPCOMING").length;
    const completedCount = matches.filter(match => match.status === "COMPLETED").length;

    return res.status(200).json({
      status: "success",
      provider: "Matchora",
      source: FEED_URL,
      sourceUpdatedAt: clean(feed.updated_at || feed.updatedAt) || null,
      generatedAt: new Date().toISOString(),
      refreshIntervalSeconds: 60,
      totalCount: matches.length,
      count: matches.length,
      liveCount,
      upcomingCount,
      completedCount,
      matches,
    });
  } catch (error) {
    const timedOut = error && error.name === "AbortError";
    console.error("[Matchora API] Source error:", error);
    return res.status(502).json({
      status: "error",
      provider: "Matchora",
      message: timedOut ? "Matchora schedule request timed out" : "Unable to load the Matchora schedule",
      detail: process.env.NODE_ENV === "development"
        ? String(error && error.message ? error.message : error)
        : undefined,
    });
  } finally {
    clearTimeout(timeout);
  }
}
