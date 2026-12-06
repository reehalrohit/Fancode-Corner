import crypto from "node:crypto";

const GROUP_LINK = "https://t.me/dguhvjkhj";
const CHANNEL_ID = "@modzone01";
const CHANNEL_LINK = "https://t.me/modzone01";
const BOT_LINK = "https://t.me/Fancode_DailyAccess_Bot?start=access";

function istDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function telegramSecret(secret) {
  return crypto.createHmac("sha256", secret).update("fancode-telegram-webhook-v1").digest("hex");
}

async function telegram(token, method, body) {
  const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(9000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) throw new Error(result.description || "Telegram API request failed");
  return result.result;
}

async function reply(token, chatId, message, replyMarkup) {
  const body = { chat_id: chatId, text: message, disable_web_page_preview: true };
  if (replyMarkup) body.reply_markup = replyMarkup;
  return telegram(token, "sendMessage", body);
}

async function isMember(token, chatId, userId) {
  const member = await telegram(token, "getChatMember", { chat_id: chatId, user_id: userId });
  return member.status === "creator" || member.status === "administrator" ||
    member.status === "member" || (member.status === "restricted" && member.is_member === true);
}

function currentCode(secret, date) {
  return crypto.createHmac("sha256", secret)
    .update("fancode-daily-access:" + date)
    .digest("hex").slice(0, 16).toUpperCase();
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false });
  }

  const secret = String(process.env.ACCESS_SECRET || "");
  const supplied = req.headers["x-telegram-bot-api-secret-token"] || "";
  if (secret.length < 32 || !safeEqual(supplied, telegramSecret(secret))) {
    return res.status(401).json({ ok: false });
  }

  const token = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) return res.status(503).json({ ok: false });

  let update = req.body;
  if (typeof update === "string") {
    try { update = JSON.parse(update); } catch { return res.status(400).json({ ok: false }); }
  }

  const message = update && update.message;
  const textValue = String(message && message.text || "").trim();
  const user = message && message.from;
  const chat = message && message.chat;
  if (!textValue || !user || user.is_bot || !chat) return res.status(200).json({ ok: true });

  const command = textValue.split(/\s+/, 1)[0].split("@", 1)[0].toLowerCase();
  const groupId = String(process.env.TELEGRAM_GROUP_ID || "").trim();

  try {
    if ((chat.type === "group" || chat.type === "supergroup") && command === "/groupid") {
      await reply(token, chat.id,
        "Discussion group ID: " + chat.id +
        "\n\nAdd this value to Vercel Production as TELEGRAM_GROUP_ID. Keep this bot as a group administrator so membership checks work.");
      return res.status(200).json({ ok: true });
    }

    if ((chat.type === "group" || chat.type === "supergroup") &&
        (command === "/start" || command === "/help" || command === "/code")) {
      await reply(token, chat.id,
        "To receive today's app access code privately, join this group and open the access bot: " + BOT_LINK);
      return res.status(200).json({ ok: true });
    }

    if (chat.type !== "private" || !["/start", "/code", "/help"].includes(command)) {
      return res.status(200).json({ ok: true });
    }

    if (!groupId) {
      await reply(token, chat.id,
        "Group verification is being configured. Please join the discussion group and try again shortly: " + GROUP_LINK);
      return res.status(200).json({ ok: true });
    }

    let groupMember;
    let channelMember;
    try {
      [groupMember, channelMember] = await Promise.all([
        isMember(token, groupId, user.id),
        isMember(token, CHANNEL_ID, user.id)
      ]);
    } catch {
      await reply(token, chat.id,
        "Membership verification is temporarily unavailable. Please ask the administrators to keep this bot as an administrator in BOTH the Request Group and @modzone01 channel.");
      return res.status(200).json({ ok: true });
    }

    if (!groupMember || !channelMember) {
      const missing = [];
      if (!groupMember) missing.push("Request Group");
      if (!channelMember) missing.push("@modzone01 channel");
      await reply(token, chat.id,
        "⛔ Access code not issued. You must join BOTH the Request Group and @modzone01 channel.\n\nMissing membership: " + missing.join(" and ") + "\n\nAfter joining both, send /code again.",
        { inline_keyboard: [
          [{ text: "Join Request Group", url: GROUP_LINK }],
          [{ text: "Join @modzone01 Channel", url: CHANNEL_LINK }]
        ] });
      return res.status(200).json({ ok: true });
    }

    const date = istDate();
    const code = currentCode(secret, date);
    await reply(token, chat.id,
      "🔐 FANCODE APP — DAILY ACCESS CODE\n\n📅 " + date + " (IST)\n🔑 " + code +
      "\n\nValid until 11:59 PM IST today. Enter this code in the Fancode app.");
    return res.status(200).json({ ok: true });
  } catch (error) {
    return res.status(200).json({ ok: false, message: error.message });
  }
}
