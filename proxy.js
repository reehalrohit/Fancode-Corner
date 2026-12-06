import { next } from "@vercel/functions";
import { createHmac, timingSafeEqual } from "node:crypto";

const COOKIE_NAME = "__Host-sc_session";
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
    if (part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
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

function issueSession(secret, now) {
  const expiry = now + SESSION_TTL_SECONDS;
  return expiry + "." + signExpiry(expiry, secret);
}

function deny(request) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) {
    return new Response(JSON.stringify({
      status: "error",
      code: "APP_ACCESS_REQUIRED",
      message: "Open this service inside the authorised Android app."
    }), {
      status: 403,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
  return Response.redirect(new URL("/blocked", url), 302);
}

export default function proxy(request) {
  const url = new URL(request.url);

  // The access notice itself must remain reachable after a denied request.
  if (url.pathname === "/blocked" || url.pathname === "/blocked.html") return next();

  // Let the IP reputation endpoint run before the app-only gate responds.
  // The endpoint performs its own strict VPN/proxy/Tor/datacenter checks.
  if (url.pathname === "/api/access-check") {
    const response = next();
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  const expectedUserAgent = process.env.APP_UA_TOKEN;
  const signingSecret = process.env.ACCESS_SECRET;

  // Fail closed if production secrets have not been configured.
  if (!expectedUserAgent || expectedUserAgent.length < 20 ||
      !signingSecret || signingSecret.length < 32) {
    return new Response("App access is temporarily unavailable.", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Retry-After": "60"
      }
    });
  }

  const now = Math.floor(Date.now() / 1000);
  const cookie = readCookie(request.headers.get("cookie"), COOKIE_NAME);
  const sessionValid = validSession(cookie, signingSecret, now);

  if (sessionValid) {
    const expiry = Number(cookie.split(".")[0]);
    const response = next();

    // Renew only when the authorised app User-Agent is still present.
    if (expiry - now <= RENEW_WINDOW_SECONDS &&
        constantTimeEqual(request.headers.get("user-agent") || "", expectedUserAgent)) {
      response.headers.append("Set-Cookie",
        COOKIE_NAME + "=" + issueSession(signingSecret, now) +
        "; Path=/; Max-Age=" + SESSION_TTL_SECONDS +
        "; HttpOnly; Secure; SameSite=Strict");
    }
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  const receivedUserAgent = request.headers.get("user-agent") || "";
  if (!constantTimeEqual(receivedUserAgent, expectedUserAgent)) return deny(request);

  const response = next();
  response.headers.append("Set-Cookie",
    COOKIE_NAME + "=" + issueSession(signingSecret, now) +
    "; Path=/; Max-Age=" + SESSION_TTL_SECONDS +
    "; HttpOnly; Secure; SameSite=Strict");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
