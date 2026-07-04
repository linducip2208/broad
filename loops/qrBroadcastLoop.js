const { query } = require("../database/dbpromise");
const { getSession, isExists, sendMessage } = require("../helper/addon/qr/index.js");
const moment = require("moment-timezone");
const logger = require("../utils/logger");

// ─── Konfigurasi ─────────────────────────────────────────────────────
const LOOP_INTERVAL = 20000;   // cek setiap 20 detik
const SESSION_TIMEOUT = 30000; // timeout session lookup (30 detik)

// ─── Track kampanye & instance yang sedang diproses ──────────────────
const processingCampaigns = new Set();
const busyInstances = new Set(); // instance yang sedang mengirim, hindari double-send

// ─── Session cache (hindari lookup berulang dalam 1 batch) ──────────
const sessionCache = new Map(); // key: uniqueId → { session, lastUsed: timestamp }

/**
 * Ambil random delay antara min dan max detik → milidetik
 */
function randomDelay(minSec, maxSec) {
  const min = Math.max(1, minSec);
  const max = Math.max(min, maxSec);
  return Math.floor(Math.random() * (max - min + 1) + min) * 1000;
}

/**
 * Cek apakah tanggal schedule sudah lewat di timezone user
 */
function hasDatePassedInTimezone(timezone, date) {
  const tz = timezone || "Asia/Jakarta";
  const momentDate = moment.tz(date, tz);
  const currentMoment = moment.tz(tz);
  return momentDate.isBefore(currentMoment);
}

/**
 * Cek apakah sekarang dalam jam kerja (work_start - work_end)
 * Support overnight: start=21:00, end=07:00 → kirim malam-sampai-pagi
 */
function isWithinWorkHours(workStart, workEnd, timezone) {
  if (!workStart || !workEnd) return true; // tidak ada batasan = 24 jam
  const tz = timezone || "Asia/Jakarta";
  const now = moment.tz(tz);
  const start = moment.tz(workStart, "HH:mm", tz);
  const end = moment.tz(workEnd, "HH:mm", tz);

  if (start.isBefore(end)) {
    // Normal: 07:00 - 21:00
    return now.isSameOrAfter(start) && now.isSameOrBefore(end);
  } else {
    // Overnight: 21:00 - 07:00
    return now.isSameOrAfter(start) || now.isSameOrBefore(end);
  }
}

/**
 * Dapatkan session Baileys dengan caching ringan
 * Cache 60 detik supaya tidak lookup ulang berkali-kali untuk instance yang sama
 */
async function getCachedSession(instanceId) {
  const cached = sessionCache.get(instanceId);
  const now = Date.now();

  if (cached && (now - cached.lastUsed) < 60000) {
    cached.lastUsed = now;
    return cached.session;
  }

  const session = await getSession(instanceId);
  if (session) {
    sessionCache.set(instanceId, { session, lastUsed: now });
  } else {
    sessionCache.delete(instanceId);
  }
  return session;
}

/**
 * Inisialisasi loop background
 */
async function initQrBroadcast() {
  logger.log("[QR-BROADCAST] Background loop started");

  setTimeout(async () => {
    try { await processBroadcasts(); }
    catch (e) { logger.error("[QR-BROADCAST] Initial processBroadcasts error:", e.message); }
  }, 2000);

  const interval = setInterval(async () => {
    try {
      await processBroadcasts();
    } catch (error) {
      logger.error("[QR-BROADCAST] Error in processing loop:", error.message);
    }
  }, LOOP_INTERVAL);

  return interval;
}

/**
 * Ambil & proses semua broadcast yang ready
 */
async function processBroadcasts() {
  try {
    const broadcasts = await query(
      `SELECT * FROM qr_broadcast 
       WHERE status IN ('QUEUE', 'IN_PROGRESS')
       ORDER BY createdAt ASC
       LIMIT 5`,
      [],
    );

    if (!broadcasts || broadcasts.length === 0) return;

    for (const bc of broadcasts) {
      if (bc.schedule) {
        const tz = bc.timezone || "Asia/Jakarta";
        if (!hasDatePassedInTimezone(tz, bc.schedule)) continue;
      }

      if (processingCampaigns.has(bc.broadcast_id)) continue;

      processingCampaigns.add(bc.broadcast_id);

      try {
        await processOneBroadcast(bc);
      } catch (error) {
        logger.error(`[QR-BROADCAST] Error processing ${bc.broadcast_id}: ${error.message}`);
      } finally {
        processingCampaigns.delete(bc.broadcast_id);
      }
    }
  } catch (error) {
    logger.error("[QR-BROADCAST] Error in processBroadcasts:", error.message);
  }
}

/**
 * Proses satu broadcast campaign (multi-instance, round-robin assigned)
 */
async function processOneBroadcast(bc) {
  if (bc.status === "QUEUE") {
    await query(`UPDATE qr_broadcast SET status = 'IN_PROGRESS' WHERE broadcast_id = ?`, [
      bc.broadcast_id,
    ]);
    bc.status = "IN_PROGRESS";
  }

  // ── 1. Parse instance IDs ──────────────────────────────────────
  let instanceIds = [];
  try {
    instanceIds = JSON.parse(bc.instance_id);
  } catch {
    instanceIds = [bc.instance_id];
  }

  // ── 2. Cek jam kerja (work hours) ─────────────────────────────
  if (bc.work_active === 1) {
    const inHours = isWithinWorkHours(bc.work_start, bc.work_end, bc.timezone);
    if (!inHours) return; // di luar jam kerja → skip, coba lagi nanti
  }

  if (!instanceIds || instanceIds.length === 0) {
    logger.error(`[QR-BROADCAST] No instance IDs found for ${bc.broadcast_id}`);
    await query(
      `UPDATE qr_broadcast_log SET status = 'FAILED', error_message = ? 
       WHERE broadcast_id = ? AND status = 'PENDING'`,
      ["Tidak ada instance QR yang tersedia", bc.broadcast_id],
    );
    await updateCounts(bc.broadcast_id);
    await markCompleteIfDone(bc.broadcast_id);
    return;
  }

  // ── 2. Pre-warm sessions untuk semua instance ──────────────────
  const sessionMap = new Map();
  for (const insId of instanceIds) {
    const session = await getCachedSession(insId);
    if (session) {
      sessionMap.set(insId, session);
    }
  }

  if (sessionMap.size === 0) {
    logger.error(`[QR-BROADCAST] No active sessions for ${bc.broadcast_id}`);
    await query(
      `UPDATE qr_broadcast_log SET status = 'FAILED', error_message = ? 
       WHERE broadcast_id = ? AND status = 'PENDING'`,
      ["Semua instance WhatsApp tidak aktif. Silakan reconnect QR.", bc.broadcast_id],
    );
    await updateCounts(bc.broadcast_id);
    await markCompleteIfDone(bc.broadcast_id);
    return;
  }

  // ── 3. Ambil pending logs dengan instance_id ───────────────────
  const pending = await query(
    `SELECT * FROM qr_broadcast_log 
     WHERE broadcast_id = ? AND status = 'PENDING'
     AND (next_retry_at IS NULL OR next_retry_at <= NOW())
     ORDER BY id ASC
     LIMIT ?`,
    [bc.broadcast_id, bc.batch_size * instanceIds.length],
  );

  if (!pending || pending.length === 0) {
    await updateCounts(bc.broadcast_id);
    await markCompleteIfDone(bc.broadcast_id);
    return;
  }

  // ── 4. Build message content ───────────────────────────────────
  let msgContent;
  try {
    msgContent = typeof bc.message_content === "string" ? JSON.parse(bc.message_content) : bc.message_content;
  } catch {
    await query(
      `UPDATE qr_broadcast_log SET status = 'FAILED', error_message = 'Format konten pesan tidak valid'
       WHERE broadcast_id = ? AND status = 'PENDING'`,
      [bc.broadcast_id],
    );
    await updateCounts(bc.broadcast_id);
    await markCompleteIfDone(bc.broadcast_id);
    return;
  }

  let sentCount = 0;

  // ── 5. Kirim per log menggunakan instance yang di-assign ───────
  for (const log of pending) {
    const [statusCheck] = await query(
      `SELECT status FROM qr_broadcast WHERE broadcast_id = ?`,
      [bc.broadcast_id],
    );
    if (!statusCheck || statusCheck.status === "PAUSED" || statusCheck.status === "STOPPED") {
      break;
    }

    const assignedInsId = log.instance_id;
    if (!assignedInsId) {
      await query(
        `UPDATE qr_broadcast_log SET status = 'FAILED', error_message = ? WHERE id = ?`,
        ["Tidak ada instance yang di-assign ke kontak ini", log.id],
      );
      continue;
    }

    const session = sessionMap.get(assignedInsId);
    if (!session) {
      // Instance ini tidak aktif — tandai skip, jangan fail global
      await query(
        `UPDATE qr_broadcast_log SET status = 'SKIPPED', error_message = ? WHERE id = ?`,
        ["Instance " + assignedInsId + " tidak aktif / session expired", log.id],
      );
      continue;
    }

    try {
      const recipient = `${log.contact_mobile}@s.whatsapp.net`;

      // ── Shortcode replacement per kontak ──────────────────
      let personalizedMsg = JSON.parse(JSON.stringify(msgContent));
      let cd = {};
      try { cd = JSON.parse(log.contact_data || "{}"); } catch {}
      const shortcodes = {
        "{{name}}": cd.name || log.contact_name || log.contact_mobile || "",
        "{{number}}": log.contact_mobile || "",
        "{{var1}}": cd.var1 || "",
        "{{var2}}": cd.var2 || "",
        "{{var3}}": cd.var3 || "",
        "{{var4}}": cd.var4 || "",
        "{{var5}}": cd.var5 || "",
      };
      const replaceShortcodes = (str) => {
        if (typeof str !== "string") return str;
        let out = str;
        for (const [key, val] of Object.entries(shortcodes)) {
          out = out.split(key).join(val);
        }
        return out;
      };
      if (personalizedMsg.text) personalizedMsg.text = replaceShortcodes(personalizedMsg.text);
      if (personalizedMsg.caption) personalizedMsg.caption = replaceShortcodes(personalizedMsg.caption);

      // Cek nomor WA hanya kalau batch kecil
      if (pending.length <= 10) {
        const exists = await isExists(session, recipient, false);
        if (!exists) {
          await query(
            `UPDATE qr_broadcast_log SET status = 'SKIPPED', error_message = ? WHERE id = ?`,
            ["Nomor tidak terdaftar di WhatsApp", log.id],
          );
          continue;
        }
      }

      await sendMessage(session, recipient, personalizedMsg);

      await query(
        `UPDATE qr_broadcast_log SET status = 'SENT', sent_at = NOW() WHERE id = ?`,
        [log.id],
      );

      sentCount++;

      // ── Random delay antar pesan (per instance) ──
      const delayMs = randomDelay(bc.min_delay, bc.max_delay);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    } catch (sendErr) {
      logger.error(`[QR-BROADCAST] Error sending to ${log.contact_mobile} via ${assignedInsId}: ${sendErr.message}`);

      const currentRetry = parseInt(log.retry_count || 0);
      const maxRetries = 3;

      if (currentRetry < maxRetries) {
        const retryDelay = (currentRetry + 1) * 60000; // 1min, 2min, 3min
        await query(
          `UPDATE qr_broadcast_log SET status = 'PENDING', retry_count = ?, error_message = ?, next_retry_at = DATE_ADD(NOW(), INTERVAL ? SECOND) WHERE id = ?`,
          [currentRetry + 1, sendErr.message?.substring(0, 300) || "Unknown error", Math.floor(retryDelay / 1000), log.id],
        );
      } else {
        await query(
          `UPDATE qr_broadcast_log SET status = 'FAILED', error_message = ? WHERE id = ?`,
          [sendErr.message?.substring(0, 500) || "Unknown error", log.id],
        );
      }
    }
  }

  // ── 6. Update counts ───────────────────────────────────────────
  await updateCounts(bc.broadcast_id);

  // ── 7. Batch delay kalau masih ada pending ─────────────────────
  if (sentCount > 0) {
    const [remaining] = await query(
      `SELECT COUNT(*) as cnt FROM qr_broadcast_log WHERE broadcast_id = ? AND status = 'PENDING'`,
      [bc.broadcast_id],
    );
    if (remaining?.cnt > 0) {
      const batchDelaySec = bc.batch_delay || 300;
      await new Promise((resolve) => setTimeout(resolve, batchDelaySec * 1000));
    }
  }

  await markCompleteIfDone(bc.broadcast_id);
}

/**
 * Update sent_count & failed_count di tabel broadcast
 */
async function updateCounts(broadcastId) {
  try {
    await query(
      `UPDATE qr_broadcast SET
        sent_count = (SELECT COUNT(*) FROM qr_broadcast_log WHERE broadcast_id = ? AND status = 'SENT'),
        failed_count = (SELECT COUNT(*) FROM qr_broadcast_log WHERE broadcast_id = ? AND status = 'FAILED')
       WHERE broadcast_id = ?`,
      [broadcastId, broadcastId, broadcastId],
    );
  } catch (error) {
    logger.error(`[QR-BROADCAST] Error updating counts for ${broadcastId}: ${error.message}`);
  }
}

/**
 * Tandai COMPLETED jika semua log sudah diproses
 */
async function markCompleteIfDone(broadcastId) {
  try {
    const [pendingCount] = await query(
      `SELECT COUNT(*) as cnt FROM qr_broadcast_log WHERE broadcast_id = ? AND status = 'PENDING'`,
      [broadcastId],
    );
    const [totalCount] = await query(
      `SELECT COUNT(*) as cnt FROM qr_broadcast_log WHERE broadcast_id = ?`,
      [broadcastId],
    );

    if (pendingCount.cnt === 0 && totalCount.cnt > 0) {
      await query(`UPDATE qr_broadcast SET status = 'COMPLETED' WHERE broadcast_id = ?`, [broadcastId]);
      logger.log(`[QR-BROADCAST] Broadcast ${broadcastId} completed`);
    }
  } catch (error) {
    logger.error(`[QR-BROADCAST] Error marking complete for ${broadcastId}: ${error.message}`);
  }
}

module.exports = { initQrBroadcast };
