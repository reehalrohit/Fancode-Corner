export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Allow", "GET");

  return res.status(410).json({
    status: "disabled",
    code: "UNSUPPORTED_THIRD_PARTY_STREAM_RESOLVER",
    message: "This endpoint has been retired. Use official provider links and embeds."
  });
}
