/**
 * MusePrime Dual-Mode Telegram Relay (Google Apps Script)
 *
 * Handles BOTH:
 *  1) MusePrime In-App Bug Reports & Feature Ideas -> forwarded straight to ADMIN_CHAT_ID
 *  2) Direct Telegram Bot Messages from ANY user (e.g. Noman messaging your bot) ->
 *     forwarded straight to ADMIN_CHAT_ID (with [UID:<chatId>]) so you never miss a message,
 *     AND replying to any forwarded message sends your reply straight back to that user!
 *
 * Setup (60 seconds, 100% Free Forever):
 *  1. Paste this entire file into https://script.google.com
 *  2. Replace BOT_TOKEN and ADMIN_CHAT_ID below.
 *  3. Deploy -> Manage deployments -> Edit -> Version: New version -> Deploy
 *     (Execute as: Me | Who has access: Anyone).
 *  4. Make sure you have sent /start to your own bot once from your main Telegram account.
 */

const BOT_TOKEN = "PASTE_YOUR_TELEGRAM_BOT_TOKEN_HERE";
const ADMIN_CHAT_ID = "PASTE_YOUR_NUMERIC_MAIN_TELEGRAM_CHAT_ID_HERE";

function sendTelegramPhoto(chatId, base64Data, filename, caption) {
  const cleanB64 = String(base64Data || "").replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  const bytes = Utilities.base64Decode(cleanB64);
  const blob = Utilities.newBlob(bytes, "image/jpeg", String(filename || "screenshot.jpg"));
  const tgUrl = "https://api.telegram.org/bot" + BOT_TOKEN + "/sendPhoto";
  return UrlFetchApp.fetch(tgUrl, {
    method: "post",
    payload: {
      chat_id: String(chatId),
      photo: blob,
      caption: String(caption || "").slice(0, 1020),
    },
    muteHttpExceptions: true,
  });
}

function sendTelegram(chatId, text) {
  const tgUrl = "https://api.telegram.org/bot" + BOT_TOKEN + "/sendMessage";
  return UrlFetchApp.fetch(tgUrl, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({
      chat_id: String(chatId),
      text: String(text).slice(0, 4000),
      disable_web_page_preview: true,
    }),
    muteHttpExceptions: true,
  });
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || "{}";
    const data = JSON.parse(raw);

    // -----------------------------------------------------------------------
    // ROUTE 1: Direct Telegram Bot Webhook Update (users messaging your bot!)
    // -----------------------------------------------------------------------
    if (typeof data.update_id === "number") {
      // Dedupe strictly by update_id (never drops separate messages from the same user!)
      const cache = CacheService.getScriptCache();
      const dedupeKey = "tg_upd_" + data.update_id;
      if (cache.get(dedupeKey)) {
        return ContentService.createTextOutput("OK");
      }
      cache.put(dedupeKey, "1", 600);

      const msg = data.message || data.edited_message;
      if (!msg || !msg.chat || !msg.chat.id) {
        return ContentService.createTextOutput("OK");
      }

      const senderId = String(msg.chat.id);
      const senderName = [msg.from && msg.from.first_name, msg.from && msg.from.last_name]
        .filter(Boolean)
        .join(" ") || "User";
      const username = msg.from && msg.from.username ? " (@" + msg.from.username + ")" : "";
      const body = (msg.text || msg.caption || "[Media / Sticker]").trim();

      // If ADMIN replies to a forwarded user message containing [UID:123456], send reply back to that user!
      if (senderId === String(ADMIN_CHAT_ID)) {
        const repliedText = (msg.reply_to_message && (msg.reply_to_message.text || msg.reply_to_message.caption)) || "";
        const uidMatch = repliedText.match(/\[UID:(\d+)\]/);
        if (uidMatch && uidMatch[1]) {
          sendTelegram(uidMatch[1], "💬 Reply from MusePrime Developer:\n\n" + body);
          sendTelegram(ADMIN_CHAT_ID, "✅ Reply sent to UID " + uidMatch[1]);
        } else if (body === "/start") {
          sendTelegram(ADMIN_CHAT_ID, "✅ MusePrime Relay Active! Both In-App Bug Reports and Direct Bot Messages will arrive here.");
        }
        return ContentService.createTextOutput("OK");
      }

      // Any non-admin user (e.g. Noman) messaging the bot -> ALWAYS forward to ADMIN_CHAT_ID!
      if (body === "/start") {
        sendTelegram(
          senderId,
          "👋 স্বাগতম! MusePrime-এর যেকোনো সমস্যা বা সাজেশন এখানে লিখুন — আপনার মেসেজ সরাসরি ডেভেলপারের কাছে পৌঁছে যাবে।"
        );
      } else {
        sendTelegram(
          senderId,
          "✅ ধন্যবাদ! আপনার মেসেজটি ডেভেলপারের কাছে পৌঁছে গেছে।"
        );
      }

      const adminText =
        "📩 Telegram Bot Message\n" +
        "━━━━━━━━━━━━━━\n" +
        "👤 From: " + senderName + username + "\n" +
        "🆔 [UID:" + senderId + "]\n\n" +
        "💬 " + body + "\n" +
        "━━━━━━━━━━━━━━\n" +
        "↩️ এই মেসেজে Reply দিলে সরাসরি ইউজারের কাছে উত্তর চলে যাবে।";
      sendTelegram(ADMIN_CHAT_ID, adminText);
      return ContentService.createTextOutput("OK");
    }

    // -----------------------------------------------------------------------
    // ROUTE 2: MusePrime In-App Bug Report / Feature Idea
    // -----------------------------------------------------------------------
    const kind = data.kind === "feature" ? "✨ Feature Idea" : "🐞 Bug Report";
    const title = String(data.title || "MusePrime User Report").slice(0, 180);
    const details = String(data.details || "(No details)").slice(0, 1800);
    const contact = String(data.contact || "Anonymous").slice(0, 120);
    const appVer = String(data.appVersion || "unknown").slice(0, 40);
    const platform = String(data.platform || "unknown").slice(0, 40);
    const diag = String(data.diagnostics || "").slice(0, 800);

    const text =
      kind + "\n" +
      "━━━━━━━━━━━━━━\n" +
      "📌 " + title + "\n\n" +
      "📝 " + details + "\n\n" +
      "👤 Contact: " + contact + "\n" +
      "📱 Platform: " + platform + " · v" + appVer + "\n" +
      "━━━━━━━━━━━━━━\n" +
      diag;

    let tgResp = null;
    if (data.screenshotBase64 && String(data.screenshotBase64).length > 32) {
      try {
        tgResp = sendTelegramPhoto(
          ADMIN_CHAT_ID,
          data.screenshotBase64,
          data.screenshotName || "screenshot.jpg",
          text
        );
        const photoCode = tgResp.getResponseCode();
        if (photoCode >= 200 && photoCode < 300) {
          if (text.length > 1000) {
            sendTelegram(ADMIN_CHAT_ID, text);
          }
          return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(
            ContentService.MimeType.JSON
          );
        }
      } catch (_photoErr) {
        // Fall through to text-only sendMessage
      }
    }

    tgResp = sendTelegram(ADMIN_CHAT_ID, text);
    const tgCode = tgResp.getResponseCode();
    if (tgCode >= 200 && tgCode < 300) {
      return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(
        ContentService.MimeType.JSON
      );
    }
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: "Telegram HTTP " + tgCode + ": " + tgResp.getContentText().slice(0, 120) })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: String(err) })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}
