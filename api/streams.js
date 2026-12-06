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
  return cleanText(value).toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 120);
}

function safePoster(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && POSTER_HOSTS.has(url.hostname) ? url.href : "";
  } catch {
    return "";
  }
}

function normalizeEventStatus(value, startValue, endValue) {
  const status = cleanText(value).toLowerCase().replace(/[\s-]+/g, "_");
  if (["live", "in_progress", "inprogress", "ongoing"].includes(status)) return "LIVE";
  if (["finished", "completed", "complete", "ended", "final"].includes(status)) return "COMPLETED";
  if (["upcoming", "scheduled", "not_started", "pending", "fixture"].includes(status)) return "UPCOMING";

  const parseDate = value => {
    const raw = cleanText(value);
    if (!raw) return NaN;
    const normalized = raw.includes("T") ? raw : raw.replace(" ", "T");
    return Date.parse(normalized);
  };

  const now = Date.now();
  const start = parseDate(startValue);
  const end = parseDate(endValue);
  if (Number.isFinite(start) && now < start) return "UPCOMING";
  if (Number.isFinite(end) && now <= end) return "LIVE";
  if (Number.isFinite(start) && now >= start && !Number.isFinite(end)) return "LIVE";
  if (Number.isFinite(end) && now > end) return "COMPLETED";
  return "UPCOMING";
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
    status: "LIVE",
    startTime: Number.isFinite(timestamp) && timestamp > 0
      ? new Date(timestamp * 1000).toISOString()
      : "",
    endTime: "",
    language: "",
    channel: "",
    poster: safePoster(item.thumbnail_url)
  };
}

function cdnPlayerUrl(channel) {
  const suppliedUrl = cleanText(channel.url);
  if (suppliedUrl) {
    try {
      const parsed = new URL(suppliedUrl);
      if (parsed.protocol === "https:" &&
          parsed.hostname === "cdnlivetv.is" &&
          parsed.pathname === "/api/v1/channels/player/") {
        return parsed.href;
      }
    } catch {}
  }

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

function normalizeCdnEvent(category, event) {
  const home = cleanText(event.homeTeam || event.home_team);
  const away = cleanText(event.awayTeam || event.away_team);
  const startTime = cleanText(event.start, cleanText(event.start_time, cleanText(event.time)));
  const endTime = cleanText(event.end, cleanText(event.end_time));
  const rawId = cleanText(event.gameID || event.gameId || event.id);
  const gameId = cleanSlug(rawId || [home, away, startTime].filter(Boolean).join("-"));
  if (!gameId || (!home && !away)) return null;

  const channel = Array.isArray(event.channels)
    ? event.channels.find(item => item && typeof item === "object") || {}
    : {};
  const channelName = cleanText(channel.channel_name || channel.name);
  const playerUrl = cdnPlayerUrl(channel);

  return {
    id: "cdnlivetv-" + gameId,
    provider: "CDN Live TV",
    providerId: "cdnlivetv",
    providerUrl: playerUrl,
    category: cleanText(category, "Other"),
    title: home && away ? home + " vs " + away : home || away,
    tournament: cleanText(event.tournament || event.league),
    team1: home,
    team2: away,
    status: normalizeEventStatus(event.status, startTime, endTime),
    startTime,
    endTime,
    language: "",
    channel: channelName,
    poster: safePoster(channel.image) ||
      safePoster(event.homeTeamIMG) ||
      safePoster(event.awayTeamIMG) ||
      safePoster(event.countryIMG)
  };
}

function normalizeCdnEvents(payload) {
  const root = payload && (payload["cdnlivetv.is"] || payload.data || payload);
  if (!root || typeof root !== "object" || Array.isArray(root)) {
    throw new Error("Unexpected CDN Live TV response format");
  }

  const eventGroups = Object.entries(root).filter(([, value]) => Array.isArray(value));
  if (!eventGroups.length) {
    throw new Error("CDN Live TV response contained no event category arrays");
  }

  const matches = [];
  let receivedEvents = 0;
  for (const [category, events] of eventGroups) {
    for (const event of events.slice(0, 300)) {
      receivedEvents++;
      if (!event || typeof event !== "object") continue;
      const match = normalizeCdnEvent(category, event);
      if (match) matches.push(match);
    }
  }
  return { matches, receivedEvents };
}

async function loadSource(source) {
  const response = await fetch(source.url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "SportsCorner/1.0 (+https://fancode-corner.vercel.app)"
    },
    signal: AbortSignal.timeout(16000),
    cache: "no-store"
  });
  if (!response.ok) throw new Error("HTTP " + response.status);

  const payload = await response.json();
  let matches;
  let received = 0;

  if (source.id === "streamfree") {
    if (!payload || !Array.isArray(payload.streams)) {
      throw new Error("Unexpected StreamFree response format");
    }
    received = payload.streams.length;
    matches = payload.streams.slice(0, 300)
      .map(normalizeStreamFree)
      .filter(Boolean);
  } else {
    const normalized = normalizeCdnEvents(payload);
    matches = normalized.matches;
    received = normalized.receivedEvents;
  }

  return { id: source.id, name: source.name, matches, received };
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
      const reason = result.reason;
      sourceStatus.push({
        id: source.id,
        name: source.name,
        status: "unavailable",
        error: cleanText(reason && reason.message, "Source request failed")
      });
      return;
    }

    sourceStatus.push({
      id: source.id,
      name: source.name,
      status: "connected",
      count: result.value.matches.length,
      received: result.value.received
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
    (Date.parse(a.startTime) || 0) - (Date.parse(b.startTime) || 0) ||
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
    completedCount: combined.filter(match => match.status === "COMPLETED").length,
    matches: combined,
    sources: sourceStatus,
    notice: "Sports Corner displays event metadata from CDN Live TV and StreamFree and links to source-provided player pages. StreamFree's streams endpoint lists streams currently up; upcoming fixtures are supplied by the CDN Live TV sports events feed. Review source terms and applicable viewing rights."
  });
}
