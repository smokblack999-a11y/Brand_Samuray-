"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { NewMessage } = require("telegram/events");

function encryptBuffer(plain, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function decryptBuffer(payload, key) {
  if (!Buffer.isBuffer(payload) || payload.length < 29) throw new Error("Invalid encrypted monitor payload");
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const ciphertext = payload.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function createTelegramMonitor(options = {}) {
  const rootDir = options.rootDir || process.env.TELEGRAM_MONITOR_DIR || path.join(process.env.DATA_DIR || path.join(__dirname, "data"), "telegram-monitor");
  const maxMediaBytes = Math.max(1024 * 1024, Math.min(Number(options.maxMediaBytes || 20 * 1024 * 1024), 50 * 1024 * 1024));
  let client = options.client || null;
  let active = null;

  function getClient() {
    if (!client) client = require("./telegram").client;
    return client;
  }

  async function loadKey() {
    await fs.mkdir(rootDir, { recursive: true, mode: 0o700 });
    await fs.chmod(rootDir, 0o700);
    const keyPath = path.join(rootDir, "monitor.key");
    try {
      const key = await fs.readFile(keyPath);
      if (key.length !== 32) throw new Error("Invalid local monitor key length");
      return key;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const key = crypto.randomBytes(32);
    try {
      await fs.writeFile(keyPath, key, { flag: "wx", mode: 0o600 });
      await fs.chmod(keyPath, 0o600);
      return key;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const existing = await fs.readFile(keyPath);
      if (existing.length !== 32) throw new Error("Invalid local monitor key length");
      return existing;
    }
  }

  function eventIdFor(key, chatId, messageId) {
    const idKey = crypto.createHmac("sha256", key).update("samurai-monitor-event-id-v1").digest();
    return crypto.createHmac("sha256", idKey).update(chatId + ":" + messageId).digest("hex");
  }

  async function writeEncrypted(filePath, value, key) {
    const encrypted = encryptBuffer(Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value), "utf8"), key);
    const tempPath = filePath + "." + crypto.randomUUID() + ".tmp";
    await fs.writeFile(tempPath, encrypted, { mode: 0o600 });
    await fs.rename(tempPath, filePath);
  }

  async function onNewMessage(event) {
    try {
      const message = event && event.message;
      if (!message || !event.isPrivate || message.out) return;
      if (!active || String(message.chatId || event.chatId || "") !== active.chatId) return;

      const key = await loadKey();
      const eventId = eventIdFor(key, active.chatId, String(message.id));
      const mediaPath = path.join(rootDir, eventId + ".media.enc");
      let mediaAvailable = false;
      let mediaMimeType = null;
      let mediaFileName = null;

      if (message.media && typeof getClient().downloadMedia === "function") {
        const tempDownload = path.join(rootDir, eventId + "." + crypto.randomUUID() + ".download");
        try {
          await getClient().downloadMedia(message, { outputFile: tempDownload });
          const stat = await fs.stat(tempDownload);
          if (stat.isFile() && stat.size > 0 && stat.size <= maxMediaBytes) {
            const bytes = await fs.readFile(tempDownload);
            await writeEncrypted(mediaPath, bytes, key);
            mediaAvailable = true;
            mediaMimeType = message.file && message.file.mimeType ? String(message.file.mimeType) : null;
            mediaFileName = message.file && message.file.name ? String(message.file.name) : null;
          }
        } catch {
          mediaAvailable = false;
        } finally {
          await fs.rm(tempDownload, { force: true }).catch(() => {});
        }
      }

      const record = {
        eventId,
        chatId: active.chatId,
        messageId: String(message.id),
        senderId: message.senderId ? String(message.senderId) : null,
        text: String(message.message || message.text || ""),
        date: message.date ? new Date(Number(message.date) * 1000).toISOString() : new Date().toISOString(),
        mediaAvailable,
        mediaMimeType,
        mediaFileName
      };
      await writeEncrypted(path.join(rootDir, eventId + ".evt"), record, key);
    } catch {
      // Message bodies and media must never be written to logs.
    }
  }

  async function start(chatIdInput) {
    const chatId = String(chatIdInput || "").trim();
    if (!/^\d+$/.test(chatId)) throw new Error("A numeric private-chat ID is required");
    if (active) {
      if (active.chatId === chatId) return status();
      throw new Error("A monitor is already active; stop it before selecting another chat");
    }

    const telegram = getClient();
    if (!telegram.connected) await telegram.connect();
    await telegram.getMe();
    const entity = await telegram.getEntity(chatId);
    if (!entity || entity.className !== "User") throw new Error("Selected chat is not a private user dialog");

    const builder = new NewMessage({ chats: [entity], incoming: true });
    const handler = (event) => onNewMessage(event);
    telegram.addEventHandler(handler, builder);
    active = { chatId, startedAt: new Date().toISOString(), handler, builder };
    return status();
  }

  async function stop() {
    if (!active) return status();
    const telegram = getClient();
    telegram.removeEventHandler(active.handler, active.builder);
    active = null;
    return status();
  }

  function status() {
    return {
      running: Boolean(active),
      chatId: active ? active.chatId : null,
      startedAt: active ? active.startedAt : null,
      storage: "local_encrypted"
    };
  }

  async function listEvents(limitInput = 100) {
    const limit = Math.max(1, Math.min(Number(limitInput) || 100, 500));
    const key = await loadKey();
    const names = (await fs.readdir(rootDir)).filter((name) => /^[a-f0-9]{64}\.evt$/.test(name));
    const records = [];
    for (const name of names) {
      try {
        const bytes = await fs.readFile(path.join(rootDir, name));
        records.push(JSON.parse(decryptBuffer(bytes, key).toString("utf8")));
      } catch {
        // Corrupt or unreadable records are skipped, never emitted as plaintext.
      }
    }
    return records.sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, limit);
  }

  async function readMedia(eventId) {
    if (!/^[a-f0-9]{64}$/.test(String(eventId || ""))) throw new Error("Invalid monitor event ID");
    const key = await loadKey();
    const filePath = path.join(rootDir, eventId + ".media.enc");
    return decryptBuffer(await fs.readFile(filePath), key);
  }

  return { start, stop, status, listEvents, readMedia };
}

module.exports = { createTelegramMonitor, encryptBuffer, decryptBuffer };
