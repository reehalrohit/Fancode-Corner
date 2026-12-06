import crypto from "node:crypto";

const COOKIE = "__Host-sc_daily";

function istDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function constantTimeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function dailyCode(secret, date) {
  return crypto.createHmac("sha256", secret)
    .update("fancode-daily-access:" + date)
    .digest("hex").slice(0, 16).toUpperCase();
}

function cookieSignature(secret, date) {
  return crypto.createHmac("sha256", secret)
    .update("daily-session:" + date).digest("base64url");
}

function secondsUntilIstMidnight() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, Number(part.value)]));
  return Math.max(60, 86400 - (values.hour * 3600 + values.minute * 60 + values.second));
}

function webhookSecret(secret) {
  return crypto.createHmac("sha256", secret).update("fancode-telegram-webhook-v1").digest("hex");
}

async function ensureTelegramWebhook(secret) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) return false;
  const base = "https://api.telegram.org/bot" + token + "/";
  const targetUrl = "https://fancode-corner.vercel.app/api/telegram/webhook";
  try {
    const infoResponse = await fetch(base + "getWebhookInfo", { cache: "no-store", signal: AbortSignal.timeout(7000) });
    const info = await infoResponse.json();
    if (info.ok === true && info.result?.url === targetUrl) return true;
    const setupResponse = await fetch(base + "setWebhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: targetUrl,
        secret_token: webhookSecret(secret),
        allowed_updates: ["message"],
        drop_pending_updates: false
      }),
      signal: AbortSignal.timeout(7000)
    });
    const setup = await setupResponse.json();
    return setupResponse.ok && setup.ok === true;
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const secret = String(process.env.ACCESS_SECRET || "");
  if (secret.length < 32) return res.status(503).json({ ok: false, code: "ACCESS_NOT_CONFIGURED" });

  const date = istDate();
  if (req.method === "GET") {
    const webhookConfigured = await ensureTelegramWebhook(secret);
    const cookie = String(req.headers.cookie || "").split(";").map(v => v.trim())
      .find(v => v.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1) || "";
    const [cookieDate, signature, extra] = cookie.split(".");
    const valid = cookieDate === date && !!signature && extra === undefined &&
      constantTimeEqual(signature, cookieSignature(secret, date));
    return res.status(200).json({ ok: true, verified: valid, date, botReady: webhookConfigured });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ ok: false, code: "METHOD_NOT_ALLOWED" });
  }

  const submitted = String(req.body?.code || "").trim().toUpperCase();
  const expected = dailyCode(secret, date);
  if (!/^[A-F0-9]{16}$/.test(submitted) || !constantTimeEqual(submitted, expected)) {
    return res.status(401).json({ ok: false, code: "INVALID_DAILY_CODE", message: "That access code is incorrect or expired. Join the discussion group and request today's code from @Fancode_DailyAccess_Bot." });
  }

  const signature = cookieSignature(secret, date);
  res.setHeader("Set-Cookie", COOKIE + "=" + date + "." + signature +
    "; Max-Age=" + secondsUntilIstMidnight() + "; Path=/; HttpOnly; Secure; SameSite=Strict");
  return res.status(200).json({ ok: true, verified: true, redirect: "/" });
}
