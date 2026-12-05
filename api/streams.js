const PROVIDERS = [
  { id: "fancode", name: "FanCode", url: "https://www.fancode.com/" },
  { id: "sonyliv", name: "SonyLIV", url: "https://www.sonyliv.com/" },
  { id: "willow", name: "Willow", url: "https://www.willow.tv/" },
  { id: "prime", name: "Prime Video", url: "https://www.primevideo.com/" }
];

export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({
      status: "error",
      code: "METHOD_NOT_ALLOWED",
      message: "Use GET to retrieve the provider directory."
    });
  }

  return res.status(200).json({
    status: "success",
    generated_at: new Date().toISOString(),
    count: 0,
    matches: [],
    providers: PROVIDERS,
    notice: "No licensed live-event data feed is connected. Use official provider destinations."
  });
}
