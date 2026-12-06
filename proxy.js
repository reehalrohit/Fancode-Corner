import { next } from "@vercel/functions";
import { createHmac, timingSafeEqual } from "node:crypto";

const COOKIE_NAME = "__Host-sc_session";
const DAILY_COOKIE = "__Host-sc_daily";
const SESSION_TTL_SECONDS = 15 * 60;
const RENEW_WINDOW_SECONDS = 5 * 60;

function constantTimeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function signExpiry(expiry, secret) {
  return createHmac("sha256", secret).update(String(expiry)).digest("base64url");
}

function readCookie(header, name) {
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

function validSession(value, secret, now) {
  const [expiryText, signature, extra] = String(value || "").split(".");
  if (!expiryText || !signature || extra !== undefined || !/^\d{10,}$/.test(expiryText)) return false;
  const expiry = Number(expiryText);
  if (!Number.isSafeInteger(expiry) || expiry <= now || expiry > now + SESSION_TTL_SECONDS + 60) return false;
  return constantTimeEqual(signature, signExpiry(expiryText, secret));
}

function istDate(now = Date.now()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(now);
}

function validDailyCookie(value, secret, now = Date.now()) {
  const [date, signature, extra] = String(value || "").split(".");
  if (!date || !signature || extra !== undefined || date !== istDate(now)) return false;
  const expected = createHmac("sha256", secret).update("daily-session:" + date).digest("base64url");
  return constantTimeEqual(signature, expected);
}

function deny(request) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) {
    return new Response(JSON.stringify({
      status: "error", code: "APP_ACCESS_REQUIRED",
      message: "Open this service inside the authorised Android app."
    }), {
      status: 403,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
    });
  }
  return Response.redirect(new URL("/blocked", url), 302);
}

export default function proxy(request) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/blocked" || path === "/blocked.html") return next();

  // Daily-code page and its verifier are reachable before daily-code validation.
  if (path === "/access-code" || path === "/access-code.html" || path === "/api/access-code") {
    const response = next();
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  // Telegram webhooks authenticate with a private Bot API secret header.
  if (path === "/api/telegram/webhook") {
    const response = next();
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  // Vercel Cron endpoint authenticates itself with ACCESS_SECRET.
  if (path === "/api/cron/daily-access-code") {
    const response = next();
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  // IP reputation check is independent and runs before the app-only gate.
  if (path === "/api/access-check") {
    const response = next();
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  const expectedUserAgent = process.env.APP_UA_TOKEN;
  const signingSecret = process.env.ACCESS_SECRET;
  if (!expectedUserAgent || expectedUserAgent.length < 20 || !signingSecret || signingSecret.length < 32) {
    return new Response("App access is temporarily unavailable.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store", "Retry-After": "60" }
    });
  }

  const now = Math.floor(Date.now() / 1000);
  const cookie = readCookie(request.headers.get("cookie"), COOKIE_NAME);
  const sessionValid = validSession(cookie, signingSecret, now);

  if (sessionValid) {
    const expiry = Number(cookie.split(".")[0]);
    if (!validDailyCookie(readCookie(request.headers.get("cookie"), DAILY_COOKIE), signingSecret)) {
      if (path.startsWith("/api/")) {
        return new Response(JSON.stringify({ status: "error", code: "DAILY_CODE_REQUIRED", message: "Enter today's Telegram access code." }), {
          status: 401, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" }
        });
      }
      return Response.redirect(new URL("/access-code", url), 302);
    }

    const response = next();
    if (expiry - now <= RENEW_WINDOW_SECONDS &&
        constantTimeEqual(request.headers.get("user-agent") || "", expectedUserAgent)) {
      response.headers.append("Set-Cookie", COOKIE_NAME + "=" + issueSession(signingSecret, now) +
        "; Path=/; Max-Age=" + SESSION_TTL_SECONDS + "; HttpOnly; Secure; SameSite=Strict");
    }
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  const receivedUserAgent = request.headers.get("user-agent") || "";
  if (!constantTimeEqual(receivedUserAgent, expectedUserAgent)) return deny(request);

  if (!validDailyCookie(readCookie(request.headers.get("cookie"), DAILY_COOKIE), signingSecret)) {
    if (path.startsWith("/api/")) {
      return new Response(JSON.stringify({ status: "error", code: "DAILY_CODE_REQUIRED", message: "Enter today's Telegram access code." }), {
        status: 401, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" }
      });
    }
    return Response.redirect(new URL("/access-code", url), 302);
  }

  const response = next();
  response.headers.append("Set-Cookie", COOKIE_NAME + "=" + issueSession(signingSecret, now) +
    "; Path=/; Max-Age=" + SESSION_TTL_SECONDS + "; HttpOnly; Secure; SameSite=Strict");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function issueSession(secret, now) {
  const expiry = now + SESSION_TTL_SECONDS;
  return expiry + "." + signExpiry(expiry, secret);
}
