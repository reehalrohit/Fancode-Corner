import crypto from "node:crypto";

function istDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, code: "METHOD_NOT_ALLOWED" });
  }

  const secret = String(process.env.ACCESS_SECRET || "");
  const authorization = String(req.headers.authorization || "");
  const expectedAuthorization = "Bearer " + secret;
  const supplied = Buffer.from(authorization);
  const expected = Buffer.from(expectedAuthorization);
  if (secret.length < 32 || supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return res.status(401).json({ ok: false, code: "UNAUTHORIZED" });
  }

  const botToken = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(process.env.TELEGRAM_CHAT_ID || "").trim();
  if (!botToken || !chatId) return res.status(503).json({ ok: false, code: "TELEGRAM_NOT_CONFIGURED" });

  const date = istDate();
  const code = crypto.createHmac("sha256", secret)
    .update("fancode-daily-access:" + date)
    .digest("hex").slice(0, 16).toUpperCase();

  const message = [
    "🔐 FANCODE APP — DAILY ACCESS CODE",
    "",
    "📅 Date: " + date + " (IST)",
    "🔑 Code: " + code,
    "",
    "This code is valid for today only and expires at 11:59 PM IST.",
    "Open the Fancode app and enter this code to continue.",
    "",
    "Official channel: https://t.me/modzone01"
  ].join("\n");

  const response = await fetch("https://api.telegram.org/bot" + botToken + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: message, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) {
    return res.status(502).json({ ok: false, code: "TELEGRAM_SEND_FAILED", telegramError: result.description || "Telegram rejected the message." });
  }

  return res.status(200).json({ ok: true, date, messageId: result.result?.message_id });
}
