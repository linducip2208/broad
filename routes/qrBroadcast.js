const router = require("express").Router();
const { query } = require("../database/dbpromise.js");
const randomstring = require("randomstring");
const validateUser = require("../middlewares/user.js");
const { checkPlan, checkQrBroadcast } = require("../middlewares/plan.js");
const logger = require("../utils/logger.js");

// ──────────────────────────────────────────────────────────────────────
// POST /add_new  —  Buat QR broadcast baru (multi-instance + round-robin)
// Body wajib: title, instance_ids (array), phonebook, message_type, message_content
// Body opsional: schedule, timezone, min_delay, max_delay, batch_size, batch_delay
// ──────────────────────────────────────────────────────────────────────
router.post("/add_new", validateUser, checkPlan, checkQrBroadcast, async (req, res) => {
  try {
    const {
      title,
      instance_ids,       // ← ARRAY of instance uniqueIds
      phonebook,
      message_type,
      message_content,
      schedule: scheduleTimestamp,
      timezone,
      min_delay,
      max_delay,
      batch_size,
      batch_delay,
      work_active,
      work_start,
      work_end,
    } = req.body;

    const { manual_numbers } = req.body;
    const manualNums = Array.isArray(manual_numbers) ? manual_numbers : [];

    // validasi wajib
    if (!title || !instance_ids || !Array.isArray(instance_ids) || instance_ids.length === 0) {
      return res.json({
        success: false,
        msg: "Harap isi semua field: title, instance_ids (array), phonebook, message_type, message_content",
      });
    }

    // phonebook.id boleh kosong kalau ada manual_numbers
    if (!phonebook?.id && manualNums.length < 1) {
      return res.json({ success: false, msg: "Pilih phonebook atau isi nomor manual" });
    }

    const validTypes = ["text", "image", "video", "audio", "document"];
    if (!validTypes.includes(message_type)) {
      return res.json({ success: false, msg: "message_type tidak valid: " + validTypes.join("|") });
    }

    if (message_type === "text" && !message_content?.text) {
      return res.json({ success: false, msg: "Text content wajib diisi untuk pesan teks" });
    }

    // ── Validasi SEMUA instance milik user & aktif ─────────────────
    const validInstances = [];
    const invalidInstances = [];

    for (const insId of instance_ids) {
      const [inst] = await query(
        `SELECT * FROM instance WHERE uniqueId = ? AND uid = ? AND status = 'ACTIVE'`,
        [insId, req.decode.uid],
      );
      if (inst) {
        validInstances.push({ uniqueId: inst.uniqueId, number: inst.number || null });
      } else {
        invalidInstances.push(insId);
      }
    }

    if (validInstances.length === 0) {
      return res.json({
        success: false,
        msg: "Tidak ada instance QR yang valid/aktif. Pastikan nomor sudah terkoneksi di WA QR Connect.",
        invalid_instances: invalidInstances,
      });
    }

    // ── Kumpulkan kontak: phonebook + manual ─────────────────────
    let contacts = [];
    let phonebookName = phonebook?.name || "Manual Input";

    if (phonebook?.id) {
      const [pb] = await query(`SELECT * FROM phonebook WHERE id = ? AND uid = ?`, [
        phonebook.id,
        req.decode.uid,
      ]);
      if (!pb) {
        return res.json({ success: false, msg: "Phonebook tidak ditemukan" });
      }
      phonebookName = pb.name || phonebook.name || "Phonebook";

      const pbContacts = await query(
        `SELECT * FROM contact WHERE phonebook_id = ? AND uid = ?`,
        [phonebook.id, req.decode.uid],
      );
      contacts = contacts.concat(pbContacts);
    }

    // Tambah nomor manual
    for (const num of manualNums) {
      const clean = String(num).replace(/[^0-9]/g, "");
      if (clean.length >= 6) {
        contacts.push({
          name: clean,
          mobile: clean,
          var1: "", var2: "", var3: "", var4: "", var5: "",
        });
      }
    }

    if (contacts.length < 1) {
      return res.json({
        success: false,
        msg: "Tidak ada nomor kontak (phonebook kosong + tidak ada nomor manual)",
      });
    }

    // ── Interval user-configurable (dalam detik) ──────────────────
    const finalMinDelay = Math.max(1, parseInt(min_delay) || 5);
    const finalMaxDelay = Math.max(finalMinDelay, parseInt(max_delay) || 15);
    const finalBatchSize = Math.max(1, parseInt(batch_size) || 30);
    const finalBatchDelay = Math.max(10, parseInt(batch_delay) || 300);

    const broadcast_id = randomstring.generate();
    const [getUser] = await query(`SELECT * FROM user WHERE uid = ?`, [req.decode.uid]);
    const userTimezone = timezone || getUser?.timezone || "Asia/Jakarta";
    const scheduleDate = scheduleTimestamp ? new Date(scheduleTimestamp) : null;

    // ── Insert campaign dengan instance_ids sebagai JSON array ────
    const instanceIdsJson = JSON.stringify(validInstances.map((i) => i.uniqueId));
    const instanceNumbersJson = JSON.stringify(validInstances.map((i) => i.number));

    await query(
      `INSERT INTO qr_broadcast (
        broadcast_id, uid, title, instance_id, instance_number,
        phonebook_id, phonebook_name, message_type, message_content,
        min_delay, max_delay, batch_size, batch_delay,
        total_contacts, status, schedule, timezone,
        work_active, work_start, work_end
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        broadcast_id,
        req.decode.uid,
        title,
        instanceIdsJson,
        instanceNumbersJson,
        phonebook.id || "_manual",
        phonebookName,
        message_type,
        JSON.stringify(message_content),
        finalMinDelay,
        finalMaxDelay,
        finalBatchSize,
        finalBatchDelay,
        contacts.length,
        scheduleDate ? "QUEUE" : "QUEUE",
        scheduleDate,
        userTimezone,
        work_active ? 1 : 0,
        work_start || null,
        work_end || null,
      ],
    );

    // ── Round-robin assign instance_id ke setiap kontak ───────────
    const logRows = contacts.map((c, index) => {
      const assignedInstance = validInstances[index % validInstances.length];
      const contactData = JSON.stringify({
        name: c.name || c.mobile || "",
        var1: c.var1 || "", var2: c.var2 || "", var3: c.var3 || "",
        var4: c.var4 || "", var5: c.var5 || "",
      });
      return [
        req.decode.uid,
        broadcast_id,
        c.name || c.mobile || "",
        c.mobile || "",
        assignedInstance.uniqueId,
        contactData,
        "PENDING",
      ];
    });

    if (logRows.length > 0) {
      await query(
        `INSERT INTO qr_broadcast_log (uid, broadcast_id, contact_name, contact_mobile, instance_id, contact_data, status) VALUES ?`,
        [logRows],
      );
    }

    // ── Hitung distribusi per instance ───────────────────────────
    const distribution = {};
    validInstances.forEach((inst) => {
      distribution[inst.number || inst.uniqueId] = 0;
    });
    contacts.forEach((_, idx) => {
      const inst = validInstances[idx % validInstances.length];
      const key = inst.number || inst.uniqueId;
      distribution[key]++;
    });

    res.json({
      success: true,
      msg: `QR broadcast berhasil dibuat dengan ${validInstances.length} instance`,
      data: {
        broadcast_id,
        total_contacts: contacts.length,
        instances_used: validInstances.length,
        invalid_instances,
        distribution,
        min_delay: finalMinDelay,
        max_delay: finalMaxDelay,
        batch_size: finalBatchSize,
        batch_delay: finalBatchDelay,
      },
    });
  } catch (err) {
    logger.error(err);
    res.json({ success: false, msg: "Terjadi kesalahan", err: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────
// GET /get_all  —  List semua QR broadcast user
// ──────────────────────────────────────────────────────────────────────
router.get("/get_all", validateUser, async (req, res) => {
  try {
    const data = await query(
      `SELECT * FROM qr_broadcast WHERE uid = ? ORDER BY createdAt DESC`,
      [req.decode.uid],
    );
    res.json({ success: true, data });
  } catch (err) {
    logger.error(err);
    res.json({ success: false, msg: "Terjadi kesalahan", err: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────
// GET /get_broadcast/:id  —  Detail satu broadcast + summary
// ──────────────────────────────────────────────────────────────────────
router.get("/get_broadcast/:id", validateUser, async (req, res) => {
  try {
    const [campaign] = await query(
      `SELECT * FROM qr_broadcast WHERE broadcast_id = ? AND uid = ?`,
      [req.params.id, req.decode.uid],
    );

    if (!campaign) {
      return res.json({ success: false, msg: "Broadcast tidak ditemukan" });
    }

    // parse instance_id JSON
    let instanceIds = [];
    try {
      instanceIds = JSON.parse(campaign.instance_id);
    } catch {}

    res.json({
      success: true,
      data: { ...campaign, instance_id_parsed: instanceIds },
    });
  } catch (err) {
    logger.error(err);
    res.json({ success: false, msg: "Terjadi kesalahan", err: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────
// POST /get_broadcast_logs  —  Ambil log pengiriman & summary stat
// ──────────────────────────────────────────────────────────────────────
router.post("/get_broadcast_logs", validateUser, async (req, res) => {
  try {
    const { broadcast_id } = req.body;

    if (!broadcast_id) {
      return res.json({ success: false, msg: "broadcast_id wajib diisi" });
    }

    const data = await query(
      `SELECT * FROM qr_broadcast_log WHERE broadcast_id = ? AND uid = ? ORDER BY id ASC`,
      [broadcast_id, req.decode.uid],
    );

    const totalSent = data.filter((l) => l.status === "SENT").length;
    const totalFailed = data.filter((l) => l.status === "FAILED").length;
    const totalPending = data.filter((l) => l.status === "PENDING").length;
    const totalSkipped = data.filter((l) => l.status === "SKIPPED").length;

    // ── Statistik per instance ──────────────────────────────────
    const perInstance = {};
    data.forEach((l) => {
      const key = l.instance_id || "unknown";
      if (!perInstance[key]) perInstance[key] = { sent: 0, failed: 0, pending: 0, skipped: 0 };
      if (l.status === "SENT") perInstance[key].sent++;
      else if (l.status === "FAILED") perInstance[key].failed++;
      else if (l.status === "PENDING") perInstance[key].pending++;
      else if (l.status === "SKIPPED") perInstance[key].skipped++;
    });

    res.json({
      success: true,
      data,
      summary: {
        total: data.length,
        sent: totalSent,
        failed: totalFailed,
        pending: totalPending,
        skipped: totalSkipped,
      },
      per_instance: perInstance,
    });
  } catch (err) {
    logger.error(err);
    res.json({ success: false, msg: "Terjadi kesalahan", err: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────
// POST /change_status  —  Pause / Resume / Stop broadcast
// ──────────────────────────────────────────────────────────────────────
router.post("/change_status", validateUser, async (req, res) => {
  try {
    const { broadcast_id, status } = req.body;

    const validTransitions = ["QUEUE", "PAUSED", "STOPPED"];
    if (!validTransitions.includes(status)) {
      return res.json({
        success: false,
        msg: "Status tidak valid. Gunakan: " + validTransitions.join(" | "),
      });
    }

    if (!broadcast_id) {
      return res.json({ success: false, msg: "broadcast_id wajib diisi" });
    }

    await query(
      `UPDATE qr_broadcast SET status = ? WHERE broadcast_id = ? AND uid = ?`,
      [status, broadcast_id, req.decode.uid],
    );

    res.json({ success: true, msg: "Status broadcast diperbarui ke " + status });
  } catch (err) {
    logger.error(err);
    res.json({ success: false, msg: "Terjadi kesalahan", err: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────
// POST /del_broadcast  —  Hapus broadcast beserta log-nya
// ──────────────────────────────────────────────────────────────────────
router.post("/del_broadcast", validateUser, async (req, res) => {
  try {
    const { broadcast_id } = req.body;

    if (!broadcast_id) {
      return res.json({ success: false, msg: "broadcast_id wajib diisi" });
    }

    await query(`DELETE FROM qr_broadcast WHERE broadcast_id = ? AND uid = ?`, [
      broadcast_id,
      req.decode.uid,
    ]);
    await query(`DELETE FROM qr_broadcast_log WHERE broadcast_id = ? AND uid = ?`, [
      broadcast_id,
      req.decode.uid,
    ]);

    res.json({ success: true, msg: "Broadcast berhasil dihapus" });
  } catch (err) {
    logger.error(err);
    res.json({ success: false, msg: "Terjadi kesalahan", err: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────
// GET /dashboard  —  Ringkasan dashboard QR broadcast
// ──────────────────────────────────────────────────────────────────────
router.get("/dashboard", validateUser, async (req, res) => {
  try {
    const uid = req.decode.uid;

    const [totalResult] = await query(
      `SELECT COUNT(*) as total FROM qr_broadcast WHERE uid = ?`, [uid]
    );
    const [activeResult] = await query(
      `SELECT COUNT(*) as total FROM qr_broadcast WHERE uid = ? AND status = 'IN_PROGRESS'`, [uid]
    );
    const [queueResult] = await query(
      `SELECT COUNT(*) as total FROM qr_broadcast WHERE uid = ? AND status = 'QUEUE'`, [uid]
    );
    const [sentResult] = await query(
      `SELECT COALESCE(SUM(sent_count),0) as total FROM qr_broadcast WHERE uid = ?`, [uid]
    );

    const [recentTotal] = await query(
      `SELECT COUNT(*) as total FROM qr_broadcast_log WHERE uid = ? AND createdAt >= DATE_SUB(NOW(), INTERVAL 30 DAY)`, [uid]
    );
    const [recentSent] = await query(
      `SELECT COUNT(*) as total FROM qr_broadcast_log WHERE uid = ? AND status = 'SENT' AND createdAt >= DATE_SUB(NOW(), INTERVAL 30 DAY)`, [uid]
    );
    const [recentFailed] = await query(
      `SELECT COUNT(*) as total FROM qr_broadcast_log WHERE uid = ? AND status = 'FAILED' AND createdAt >= DATE_SUB(NOW(), INTERVAL 30 DAY)`, [uid]
    );

    res.json({
      success: true,
      data: {
        total_campaigns: totalResult.total || 0,
        active_campaigns: activeResult.total || 0,
        queued_campaigns: queueResult.total || 0,
        total_messages_sent: sentResult.total || 0,
        thirty_days: {
          total: recentTotal.total || 0,
          sent: recentSent.total || 0,
          failed: recentFailed.total || 0,
        },
      },
    });
  } catch (err) {
    logger.error(err);
    res.json({ success: false, msg: "Terjadi kesalahan", err: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────
// GET /active_instances  —  List semua instance QR aktif (untuk dropdown)
// ──────────────────────────────────────────────────────────────────────
router.get("/active_instances", validateUser, async (req, res) => {
  try {
    const instances = await query(
      `SELECT uniqueId, number, title FROM instance WHERE uid = ? AND status = 'ACTIVE' ORDER BY createdAt DESC`,
      [req.decode.uid],
    );
    res.json({ success: true, data: instances });
  } catch (err) {
    logger.error(err);
    res.json({ success: false, msg: "Terjadi kesalahan" });
  }
});

// ──────────────────────────────────────────────────────────────────────
// GET /export_csv/:id  —  Export log broadcast ke CSV
// ──────────────────────────────────────────────────────────────────────
router.get("/export_csv/:id", validateUser, async (req, res) => {
  try {
    const logs = await query(
      `SELECT contact_name as Nama, contact_mobile as Nomor, status as Status, 
              instance_id as Instance, error_message as Error, 
              DATE_FORMAT(sent_at, '%Y-%m-%d %H:%i:%s') as Terkirim
       FROM qr_broadcast_log 
       WHERE broadcast_id = ? AND uid = ?
       ORDER BY id ASC`,
      [req.params.id, req.decode.uid],
    );

    if (!logs || logs.length === 0) {
      return res.json({ success: false, msg: "Tidak ada log" });
    }

    const headers = Object.keys(logs[0]);
    const csvRows = [headers.join(",")];
    logs.forEach((row) => {
      csvRows.push(headers.map((h) => '"' + String(row[h] || "").replace(/"/g, '""') + '"').join(","));
    });

    const csv = "\uFEFF" + csvRows.join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="broadcast-${req.params.id}.csv"`);
    res.send(csv);
  } catch (err) {
    logger.error(err);
    res.json({ success: false, msg: err.message });
  }
});

module.exports = router;
