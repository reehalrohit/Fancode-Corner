const SOURCES = [
  {
    id: "streamfree",
    name: "StreamFree",
    url: "https://streamfree.top/api/v1/streams"
  },
  {
    id: "cdnlivetv",
    name: "CDN Live TV",
    url: "https://api.cdnlivetv.is/api/v1/events/sports/?user=cdnlivetv&plan=free"
  }
];

const POSTER_HOSTS = new Set([
  "streamfree.top",
  "www.streamfree.top",
  "api.cdnlivetv.is",
  "flagcdn.com"
]);

function cleanText(value, fallback = "") {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, 240)
    : fallback;
}

function cleanSlug(value) {
  return cleanText(value).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 120);
}

function safePoster(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && POSTER_HOSTS.has(url.hostname) ? url.href : "";
  } catch {
    return "";
  }
}

function normalizeStreamFree(item) {
  const name = cleanText(item.name);
  const categorySlug = cleanText(item.category).toLowerCase();
  const streamKey = cleanText(item.stream_key);
  if (!name || !/^[a-z0-9_-]{1,120}$/.test(categorySlug) ||
      !/^[a-zA-Z0-9_-]{1,120}$/.test(streamKey)) return null;

  let embedUrl;
  try {
    embedUrl = new URL(item.embed_url);
    const expectedPath = "/embed/" + categorySlug + "/" + streamKey;
    if (embedUrl.protocol !== "https:" ||
        embedUrl.hostname !== "streamfree.top" ||
        embedUrl.pathname !== expectedPath ||
        embedUrl.search || embedUrl.hash) return null;
  } catch {
    return null;
  }

  const timestamp = Number(item.match_timestamp);
  const sourceStatus = cleanText(item.status || item.event_status || item.state).toLowerCase();
  const status = ["live", "in_progress", "in-progress"].includes(sourceStatus)
    ? "LIVE"
    : ["finished", "completed", "ended", "final"].includes(sourceStatus)
      ? "COMPLETED"
      : ["upcoming", "scheduled", "not_started", "not-started"].includes(sourceStatus)
        ? "UPCOMING"
        : "UPCOMING";

  return {
    id: "streamfree-" + streamKey.toLowerCase(),
    provider: "StreamFree",
    providerId: "streamfree",
    providerUrl: embedUrl.href,
    category: cleanText(item.category, "Other"),
    title: name,
    tournament: cleanText(item.league),
    team1: "",
    team2: "",
    status,
    startTime: Number.isFinite(timestamp) && timestamp > 0
      ? new Date(timestamp * 1000).toISOString()
      : "",
    language: "",
    channel: "",
    poster: safePoster(item.thumbnail_url)
  };
}

function cdnPlayerUrl(channel) {
  const name = cleanText(channel.channel_name);
  const code = cleanSlug(channel.channel_code);
  if (!name || !code) return "";

  const url = new URL("https://cdnlivetv.is/api/v1/channels/player/");
  url.searchParams.set("name", name);
  url.searchParams.set("code", code);
  url.searchParams.set("user", "cdnlivetv");
  url.searchParams.set("plan", "free");
  return url.href;
}

function normalizeCdnEvent(category, event, channel) {
  const gameId = cleanSlug(event.gameID);
  const playerUrl = cdnPlayerUrl(channel);
  if (!gameId || !playerUrl) return null;

  const home = cleanText(event.homeTeam);
  const away = cleanText(event.awayTeam);
  const channelName = cleanText(channel.channel_name);
  const statusText = cleanText(event.status, "upcoming").toLowerCase();
  const status = statusText === "live"
    ? "LIVE"
    : statusText === "finished" || statusText === "completed"
      ? "COMPLETED"
      : "UPCOMING";
  const eventKey = [gameId, cleanSlug(channel.channel_code), cleanSlug(channelName)]
    .filter(Boolean).join("-");

  return {
    id: "cdnlivetv-" + eventKey,
    provider: "CDN Live TV",
    providerId: "cdnlivetv",
    providerUrl: playerUrl,
    category: cleanText(category, "Other"),
    title: home && away ? home + " vs " + away : "Sports event",
    tournament: cleanText(event.tournament),
    team1: home,
    team2: away,
    status,
    startTime: cleanText(event.start, cleanText(event.time)),
    language: "",
    channel: channelName,
    poster: safePoster(channel.image) ||
      safePoster(event.homeTeamIMG) ||
      safePoster(event.countryIMG)
  };
}

function normalizeCdnEvents(payload) {
  const root = payload && payload["cdnlivetv.is"];
  if (!root || typeof root !== "object" || Array.isArray(root)) {
    throw new Error("Unexpected CDN Live TV response format");
  }

  const matches = [];
  for (const [category, events] of Object.entries(root)) {
    if (!Array.isArray(events)) continue;
    for (const event of events.slice(0, 200)) {
      const channels = Array.isArray(event.channels) ? event.channels : [];
      for (const channel of channels.slice(0, 8)) {
        const match = normalizeCdnEvent(category, event, channel || {});
        if (match) matches.push(match);
      }
    }
  }
  return matches;
}

async function loadSource(source) {
  const response = await fetch(source.url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(9000),
    cache: "no-store"
  });
  if (!response.ok) throw new Error("HTTP " + response.status);

  const payload = await response.json();
  let matches;

  if (source.id === "streamfree") {
    if (!payload || !Array.isArray(payload.streams)) {
      throw new Error("Unexpected StreamFree response format");
    }
    matches = payload.streams.slice(0, 250)
      .map(normalizeStreamFree)
      .filter(Boolean);
  } else {
    matches = normalizeCdnEvents(payload);
  }

  return { id: source.id, name: source.name, matches };
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=30");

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

    sourceStatus.push({
      id: source.id,
      name: source.name,
      status: "connected",
      count: result.value.matches.length
    });

    for (const match of result.value.matches) {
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
    notice: "Sports Corner displays event metadata from external feeds and opens source-provided player pages. It does not host, extract, proxy, or modify the underlying broadcasts. Check each provider's terms and applicable viewing rights."
  });
}
