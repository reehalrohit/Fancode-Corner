const SOURCES = [
  {
    id: "fancode",
    name: "FanCode",
    url: "https://raw.githubusercontent.com/drmlive/fancode-live-events/main/fancode.json",
    providerUrl: "https://www.fancode.com/"
  },
  {
    id: "sonyliv",
    name: "SonyLIV",
    url: "https://raw.githubusercontent.com/drmlive/sliv-live-events/main/sonyliv.json",
    providerUrl: "https://www.sonyliv.com/"
  },
  {
    id: "sonyliv",
    name: "SonyLIV",
    url: "https://raw.githubusercontent.com/sportlive18/nnn-pro/main/sonyliv.json",
    providerUrl: "https://www.sonyliv.com/"
  }
];

const POSTER_HOSTS = new Set([
  "www.fancode.com",
  "fancode.com",
  "images.fancode.com",
  "origin-staticv2.sonyliv.com"
]);

function safePoster(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && POSTER_HOSTS.has(url.hostname) ? url.href : "";
  } catch {
    return "";
  }
}

function cleanText(value, fallback = "") {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, 240)
    : fallback;
}

function normalizeFanCode(item) {
  const statusText = cleanText(item.status, "UPCOMING").toUpperCase();
  const status = statusText.includes("LIVE")
    ? "LIVE"
    : statusText.includes("COMPLET") || statusText.includes("ENDED")
      ? "COMPLETED"
      : "UPCOMING";

  return {
    id: "fancode-" + String(item.match_id ?? ""),
    provider: "FanCode",
    providerId: "fancode",
    providerUrl: "https://www.fancode.com/",
    category: cleanText(item.event_category, "Other"),
    title: cleanText(item.match_name, cleanText(item.title, "Sports event")),
    tournament: cleanText(item.event_name),
    team1: cleanText(item.team_1),
    team2: cleanText(item.team_2),
    status,
    startTime: cleanText(item.startTime),
    language: "",
    channel: "",
    poster: safePoster(item.src)
  };
}

function normalizeSony(item) {
  const live = item.isLive === true || String(item.isLive).toLowerCase() === "true";
  const contentId = String(item.contentId ?? "");
  const eventName = cleanText(item.match_name, cleanText(item.event_name, "Sports event"));
  const category = cleanText(item.event_category, "Other");

  return {
    id: "sonyliv-" + contentId,
    provider: "SonyLIV",
    providerId: "sonyliv",
    providerUrl: "https://www.sonyliv.com/",
    category,
    title: eventName.replace(/^Upcoming\s*[-:]\s*/i, ""),
    tournament: cleanText(item.event_name),
    team1: "",
    team2: "",
    status: live ? "LIVE" : "UPCOMING",
    startTime: "",
    language: cleanText(item.audioLanguageName),
    channel: cleanText(item.broadcast_channel),
    poster: safePoster(item.src)
  };
}

async function loadSource(source) {
  const response = await fetch(source.url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(9000),
    cache: "no-store"
  });
  if (!response.ok) throw new Error("HTTP " + response.status);

  const payload = await response.json();
  if (!payload || !Array.isArray(payload.matches)) {
    throw new Error("Unexpected feed format");
  }

  const matches = payload.matches.slice(0, 300).map(source.id === "fancode"
    ? normalizeFanCode
    : normalizeSony);

  return {
    id: source.id,
    name: source.name,
    updatedAt: cleanText(payload["last update time"]),
    matches
  };
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({
      status: "error",
      code: "METHOD_NOT_ALLOWED",
      message: "Use GET to retrieve sports event listings."
    });
  }

  const results = await Promise.allSettled(SOURCES.map(loadSource));
  const sourceStatus = [];
  const combined = [];
  const seen = new Set();

  results.forEach((result, index) => {
    const source = SOURCES[index];
    if (result.status !== "fulfilled") {
      sourceStatus.push({
        id: source.id,
        name: source.name,
        status: "unavailable"
      });
      return;
    }

    const feed = result.value;
    sourceStatus.push({
      id: source.id,
      name: source.name,
      status: "connected",
      updatedAt: feed.updatedAt,
      count: feed.matches.length
    });

    for (const match of feed.matches) {
      if (!match.id || seen.has(match.id)) continue;
      seen.add(match.id);
      combined.push(match);
    }
  });

  const priority = { LIVE: 0, UPCOMING: 1, COMPLETED: 2 };
  combined.sort((a, b) =>
    (priority[a.status] ?? 3) - (priority[b.status] ?? 3) ||
    a.provider.localeCompare(b.provider) ||
    a.title.localeCompare(b.title)
  );

  const connected = sourceStatus.some(source => source.status === "connected");
  return res.status(connected ? 200 : 503).json({
    status: connected ? "success" : "error",
    generatedAt: new Date().toISOString(),
    count: combined.length,
    liveCount: combined.filter(match => match.status === "LIVE").length,
    upcomingCount: combined.filter(match => match.status === "UPCOMING").length,
    matches: combined,
    sources: sourceStatus,
    notice: "Listings are sourced from external community-maintained JSON feeds. Viewing takes place on the official provider website. Sports Corner does not host or proxy video."
  });
}
