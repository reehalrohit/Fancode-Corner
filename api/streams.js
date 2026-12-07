
const FEED_URL =
  "https://raw.githubusercontent.com/drmlive/fancode-live-events/main/fancode.json";

const IMAGE_HOSTS = [
  "fancode.com",
  "images.fancode.com"
];

function clean(value, fallback = "") {
  if (typeof value !== "string" && typeof value !== "number") {
    return fallback;
  }

  return String(value).trim().slice(0, 300) || fallback;
}

function safeImage(value) {
  try {
    const url = new URL(value);

    const allowed = IMAGE_HOSTS.some(host =>
      url.hostname === host ||
      url.hostname.endsWith("." + host)
    );

    return url.protocol === "https:" && allowed
      ? url.href
      : "";
  } catch {
    return "";
  }
}

function normalizeMatch(item) {
  const matchId = clean(item.match_id);

  if (!/^\d+$/.test(matchId)) return null;

  const status = clean(item.status).toUpperCase();

  if (status !== "LIVE" && status !== "UPCOMING") {
    return null;
  }

  return {
    id: "fancode-" + matchId,
    matchId,
    provider: "FanCode",
    category: clean(item.event_category, "Other"),
    title: clean(item.title, "Sports event"),
    matchName: clean(item.match_name),
    tournament: clean(item.event_name),
    team1: clean(item.team_1),
    team2: clean(item.team_2),
    status,
    startTime: clean(item.startTime),
    poster: safeImage(item.src),

    // No playback URL is supplied by the JSON feed.
    providerUrl: null
  };
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Cache-Control",
    "public, s-maxage=15, stale-while-revalidate=15"
  );

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");

    return res.status(405).json({
      status: "error",
      message: "GET requests only"
    });
  }

  try {
    const response = await fetch(FEED_URL, {
      headers: {
        Accept: "application/json"
      },
      cache: "no-store",
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) {
      throw new Error("FanCode feed HTTP " + response.status);
    }

    const payload = await response.json();

    if (!payload || !Array.isArray(payload.matches)) {
      throw new Error("Invalid FanCode feed structure");
    }

    const matches = payload.matches
      .map(normalizeMatch)
      .filter(Boolean);

    // Live events always appear first.
    matches.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "LIVE" ? -1 : 1;
      }

      return a.startTime.localeCompare(b.startTime);
    });

    const liveCount = matches.filter(
      match => match.status === "LIVE"
    ).length;

    const upcomingCount = matches.filter(
      match => match.status === "UPCOMING"
    ).length;

    return res.status(200).json({
      status: "success",
      provider: "FanCode",
      source: FEED_URL,
      sourceUpdatedAt: payload["last update time"] || null,
      generatedAt: new Date().toISOString(),
      count: matches.length,
      liveCount,
      upcomingCount,
      matches
    });

  } catch (error) {
    console.error("[FanCode API]", error);

    return res.status(502).json({
      status: "error",
      provider: "FanCode",
      message: error.message || "Unable to retrieve FanCode events"
    });
  }
}
