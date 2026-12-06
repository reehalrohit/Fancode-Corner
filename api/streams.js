export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({
      status: "error",
      code: "METHOD_NOT_ALLOWED",
      message: "Use GET to retrieve sports event listings."
    });
  }

  // All previous event-feed integrations have been intentionally removed.
  // New providers can be configured separately when their sources are supplied.
  return res.status(200).json({
    status: "success",
    generatedAt: new Date().toISOString(),
    count: 0,
    liveCount: 0,
    upcomingCount: 0,
    matches: [],
    sources: [],
    notice: "No event sources are configured. New sources will be added separately."
  });
}
