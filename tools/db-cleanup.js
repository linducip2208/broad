#!/usr/bin/env node
/**
 * DB Cleanup / Reset (aman) — untuk membersihkan data TIDAK PENTING (chat & log)
 * saat database sudah besar. SELALU backup dulu sebelum menghapus.
 *
 * Yang DIBERSIHKAN (tidak penting):
 *   - Chat & percakapan: beta_conversation, flow_session (+ beta_chats hanya di mode --all)
 *   - Log: broadcast_log, beta_campaign_logs, beta_api_logs, webhook_logs,
 *          qr_broadcast_log, wa_call_logs, agent_chats
 *   - Statistik/opsional: ai_usage_log, ai_spam_mute
 *
 * Yang TIDAK PERNAH disentuh (penting): user, plan, orders, instance (koneksi WA),
 *   beta_flows, beta_chatbot, flow*, ai_config, ai_knowledge, contact, phonebook,
 *   templets, smtp, webhooks, meta_api, quick_reply, dsb.
 *
 * PEMAKAIAN:
 *   node tools/db-cleanup.js                      # DRY-RUN (lihat saja, tidak menghapus)
 *   node tools/db-cleanup.js --days 30 --confirm  # backup + hapus data lebih lama dari 30 hari
 *   node tools/db-cleanup.js --all --confirm      # backup + kosongkan semua chat/log (TRUNCATE)
 *   node tools/db-cleanup.js --days 30 --confirm --include-chatlist  # sekalian beta_chats (inbox list)
 *   node tools/db-cleanup.js --all --confirm --no-backup             # tanpa backup (tidak disarankan)
 */

require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { query } = require("../database/dbpromise.js");

// ── kolom tanggal per tabel ───────────────────────────────────────────────
const CHAT = { beta_conversation: "createdAt", flow_session: "createdAt" };
const LOGS = {
  broadcast_log: "createdAt",
  beta_campaign_logs: "createdAt",
  beta_api_logs: "createdAt",
  webhook_logs: "created_at",
  qr_broadcast_log: "createdAt",
  wa_call_logs: "created_at",
  agent_chats: "createdAt",
};
const STATS = { ai_usage_log: "created_at", ai_spam_mute: "created_at" };
const CHATLIST = { beta_chats: "createdAt" }; // inbox thread list — hanya bila diminta

// ── argumen ────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const getVal = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const confirm = has("--confirm");
const all = has("--all");
const noBackup = has("--no-backup");
const includeChatList = has("--include-chatlist");
const days = parseInt(getVal("--days", "90"), 10);

let targets = { ...CHAT, ...LOGS, ...STATS };
if (all || includeChatList) targets = { ...targets, ...CHATLIST };

const DB = process.env.DBNAME;

function tableExists(rows) { return rows && rows.length; }

async function countRows(table, dateCol) {
  try {
    if (all) {
      const [r] = await query(`SELECT COUNT(*) AS c FROM \`${table}\``);
      return r.c;
    }
    const [r] = await query(
      `SELECT COUNT(*) AS c FROM \`${table}\` WHERE \`${dateCol}\` < (NOW() - INTERVAL ? DAY)`,
      [days]
    );
    return r.c;
  } catch (e) { return -1; }
}

// ── backup via mysqldump (fallback JSON) ────────────────────────────────────
function backupWithMysqldump(outFile) {
  const bin = process.env.MYSQLDUMP_PATH || "mysqldump";
  const a = [
    `-h${process.env.DBHOST || "localhost"}`,
    `-P${process.env.DBPORT || 3306}`,
    `-u${process.env.DBUSER}`,
    `-p${process.env.DBPASS}`,
    "--single-transaction", "--quick", "--skip-lock-tables",
    DB,
    ...Object.keys(targets),
  ];
  const res = spawnSync(bin, a, { encoding: "buffer", maxBuffer: 1024 * 1024 * 512 });
  if (res.status === 0 && res.stdout && res.stdout.length > 0) {
    fs.writeFileSync(outFile, res.stdout);
    return true;
  }
  return false;
}

async function backupWithJson(outFile) {
  const dump = {};
  for (const table of Object.keys(targets)) {
    try { dump[table] = await query(`SELECT * FROM \`${table}\``); }
    catch (e) { dump[table] = { error: e.message }; }
  }
  fs.writeFileSync(outFile, JSON.stringify(dump, null, 2), "utf8");
}

(async () => {
  console.log("=== DB Cleanup (aman) ===");
  console.log(`Mode      : ${all ? "SEMUA (truncate)" : `lebih lama dari ${days} hari`}`);
  console.log(`Confirm   : ${confirm ? "YA (akan menghapus)" : "TIDAK (dry-run)"}`);
  console.log("");

  // 1) Ringkasan
  let totalToDelete = 0;
  console.log("Rencana pembersihan:");
  for (const [table, dateCol] of Object.entries(targets)) {
    const c = await countRows(table, dateCol);
    if (c < 0) { console.log(`  - ${table.padEnd(22)}: (tabel tidak ada / dilewati)`); continue; }
    totalToDelete += c;
    console.log(`  - ${table.padEnd(22)}: ${c.toLocaleString("id-ID")} baris akan dihapus`);
  }
  console.log(`\nTotal baris yang akan dihapus: ${totalToDelete.toLocaleString("id-ID")}`);

  if (!confirm) {
    console.log("\n[DRY-RUN] Tidak ada yang dihapus. Tambahkan --confirm untuk eksekusi (backup otomatis).");
    process.exit(0);
  }

  // 2) Backup
  if (!noBackup) {
    const dir = path.join(__dirname, "..", "backups");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const sqlFile = path.join(dir, `cleanup-${ts}.sql`);
    console.log("\nBackup dulu…");
    let ok = false;
    try { ok = backupWithMysqldump(sqlFile); } catch (e) { ok = false; }
    if (ok) {
      console.log(`  ✓ Backup SQL: ${sqlFile}`);
    } else {
      const jsonFile = path.join(dir, `cleanup-${ts}.json`);
      console.log("  ! mysqldump tidak tersedia — fallback backup JSON…");
      await backupWithJson(jsonFile);
      console.log(`  ✓ Backup JSON: ${jsonFile}`);
    }
  } else {
    console.log("\n[!] --no-backup: melewati backup (tidak disarankan).");
  }

  // 3) Hapus
  console.log("\nMenghapus…");
  for (const [table, dateCol] of Object.entries(targets)) {
    try {
      if (all) {
        await query(`TRUNCATE TABLE \`${table}\``);
        console.log(`  ✓ ${table}: dikosongkan (TRUNCATE)`);
      } else {
        const r = await query(
          `DELETE FROM \`${table}\` WHERE \`${dateCol}\` < (NOW() - INTERVAL ? DAY)`,
          [days]
        );
        console.log(`  ✓ ${table}: ${(r.affectedRows || 0).toLocaleString("id-ID")} baris dihapus`);
      }
    } catch (e) {
      console.log(`  ✗ ${table}: gagal — ${e.message}`);
    }
  }

  console.log("\nSelesai. Jalankan `OPTIMIZE TABLE` bila ingin mengecilkan file di disk.");
  process.exit(0);
})();
