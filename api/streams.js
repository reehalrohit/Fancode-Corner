const SOURCES = [
  {
    id: "fancode",
    name: "FanCode",
    url: "https://raw.githubusercontent.com/kajju027/Fancode-Events-Json/main/fancode.json",
    providerUrl: "https://www.fancode.com/"
  },
  {
    id: "sonyliv",
    name: "SonyLIV",
    url: "https://raw.githubusercontent.com/drmlive/sliv-live-events/main/sonyliv.json",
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

  // This feed is used for event discovery only. Any playlist/stream fields
  // supplied by third parties are deliberately ignored; playback stays with FanCode.
  return {
    id: "fancode-" + String(item.match_id ?? ""),
    provider: "FanCode",
    providerId: "fancode",
    providerUrl: "https://www.fancode.com/",
    category: cleanText(item.category, "Other"),
    title: cleanText(item.title, "Sports event"),
    tournament: cleanText(item.tournament),
    team1: "",
    team2: "",
    status,
    startTime: cleanText(item.startTime),
    language: cleanText(item.language),
    channel: "",
    poster: safePoster(item.image)
  };
}

function normalizeSony(item) {
  const live = item.isLive === true || String(item.isLive).toLowerCase() === "true";
  const contentId = String(item.contentId ?? "");
  const rawEventName = cleanText(item.match_name, cleanText(item.event_name, "Sports event"));
  const title = rawEventName.replace(/^Upcoming\s*[-:]\s*/i, "");
  const category = cleanText(item.event_category, "Other");
  const streamUrl = safeSonyStreamUrl(item.video_url || item.pub_url || item.dai_url || "");
  const language = cleanText(item.audioLanguageName, "Original");
  const streams = streamUrl ? [{
    language,
    variants: [{ quality: "Auto", url: streamUrl }]
  }] : [];

  return {
    id: "sonyliv-" + contentId, provider: "SonyLIV", providerId: "sonyliv",
    providerUrl: "https://www.sonyliv.com/", category,
    title,
    tournament: item.match_name ? cleanText(item.event_name) : "",
    team1: "", team2: "",
    status: live ? "LIVE" : "UPCOMING", startTime: "",
    language: cleanText(item.audioLanguageName),
    channel: cleanText(item.broadcast_channel),
    poster: safePoster(item.src),
    streams
  };
}

function safeSonyStreamUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "sonyeventsglobal.akamaized.net" ||
        !url.pathname.endsWith(".m3u8") || url.username || url.password || url.hash) return "";

    // SonyLIV's direct CDN may require a short-lived hdnea signature.
    // Accept only that signature parameter and reject expired links.
    if (url.search) {
      const entries = [...url.searchParams.entries()];
      if (entries.length !== 1 || entries[0][0] !== "hdnea") return "";
      const token = entries[0][1];
      const expiry = token.match(/(?:^|~)exp=(\d+)/);
      const signature = token.match(/(?:^|~)hmac=([a-f0-9]+)/i);
      if (!expiry || !signature || Number(expiry[1]) <= Math.floor(Date.now() / 1000) + 10) return "";
    }
    return url.href;
  } catch { return ""; }
}

function normalizeSonyPlayback(item, status) {
  const info = item.video_info || {};
  const streamInfo = item.stream_info || {};
  const imageInfo = item.image_cdn || {};
  const audioLinks = Array.isArray(item.multiple_audio_links) ? item.multiple_audio_links : [];
  const streams = [];
  for (const audio of audioLinks) {
    const data = audio && audio.data ? audio.data : {};
    const url = safeSonyStreamUrl(data.Playback_videoURL);
    if (!url) continue;
    const language = cleanText(audio.language, cleanText(audio.lang_code, "Original"));
    if (!streams.some(group => group.language === language)) {
      streams.push({ language, variants: [{ quality: "Auto", url }] });
    }
  }
  const genres = Array.isArray(info.genres) ? info.genres : [];
  const audioLanguages = Array.isArray(streamInfo.audio_language_list) ? streamInfo.audio_language_list : [];
  const language = cleanText(audioLanguages[0]?.lang_label, cleanText(audioLanguages[0]?.lang_code, ""));
  return {
    id: "sonyliv-" + String(item.contentId ?? ""), provider: "SonyLIV", providerId: "sonyliv",
    providerUrl: "https://www.sonyliv.com/", category: cleanText(genres[0], "Other"),
    title: cleanText(info.episodeTitle, cleanText(info.title, "Sports event")).replace(/^Upcoming\s*[-:]\s*/i, ""),
    tournament: cleanText(info.title), team1: "", team2: "", status,
    startTime: cleanText(item.air_dates?.contractStartDate), language,
    channel: cleanText(streamInfo.broadcast_channel),
    poster: safePoster(imageInfo.thumbnail || imageInfo.landscape_thumb), streams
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
  let matches;
  let updatedAt;
  if (source.id === "sonyliv_playback") {
    if (!payload || !Array.isArray(payload.data) || !Array.isArray(payload.upcoming)) {
      throw new Error("Unexpected SonyLIV playback feed format");
    }
    matches = [
      ...payload.data.slice(0, 150).map(item => normalizeSonyPlayback(item, "LIVE")),
      ...payload.upcoming.slice(0, 150).map(item => normalizeSonyPlayback(item, "UPCOMING"))
    ];
    updatedAt = cleanText(payload.last_updated);
  } else {
    if (!payload || !Array.isArray(payload.matches)) throw new Error("Unexpected feed format");
    const normalizer = source.id === "fancode" ? normalizeFanCode : normalizeSony;
    matches = payload.matches.slice(0, 300).map(normalizer);
    updatedAt = cleanText(payload["last update time"]);
  }
  return { id: source.id, name: source.name, updatedAt, matches };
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
  const byId = new Map();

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
      if (!match.id) continue;
      const existing = byId.get(match.id);
      if (existing) {
        if (Array.isArray(match.streams) && match.streams.length) existing.streams = match.streams;
        if (match.poster && !existing.poster) existing.poster = match.poster;
        if (match.team1 && !existing.team1) existing.team1 = match.team1;
        if (match.team2 && !existing.team2) existing.team2 = match.team2;
        continue;
      }
      byId.set(match.id, match);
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
    notice: "FanCode event metadata is sourced from the configured public JSON feed. Third-party playlist and stream fields are ignored; playback opens the official FanCode service. Sports Corner does not host or proxy video or bypass provider authorization."
  });
}
