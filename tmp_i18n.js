const fs = require("fs");
const path = require("path");
const dir = "D:/project laravel/chatbalaspro/languages";
const enPath = path.join(dir, "English.json");
const idPath = path.join(dir, "Indonesian.json");

const en = JSON.parse(fs.readFileSync(enPath, "utf8"));
const id = JSON.parse(fs.readFileSync(idPath, "utf8"));

const enBefore = Object.keys(en).length;
const idBefore = Object.keys(id).length;

// [English, Indonesian]
const add = {
  dashboard: ["Dashboard", "Dasbor"],
  broadcasts: ["Broadcasts", "Siaran"],
  campaigns: ["Campaigns", "Kampanye"],
  templates: ["Templates", "Templat"],
  scheduled: ["Scheduled", "Terjadwal"],
  broadcastReports: ["Reports", "Laporan"],
  chatbots: ["Chatbots & AI", "Chatbot & AI"],
  aiResponses: ["AI Responses", "Respons AI"],
  triggers: ["Triggers", "Pemicu"],
  messageStats: ["Message Stats", "Statistik Pesan"],
  agentPerformance: ["Agent Performance", "Kinerja Agen"],
  settings: ["Settings", "Pengaturan"],
  general: ["General", "Umum"],
  notifications: ["Notifications", "Notifikasi"],
  usersAndPlans: ["Users & Plans", "Pengguna & Paket"],
  frontContent: ["Front-End Content", "Konten Frontend"],
  dataIntegrations: ["Data & Integrations", "Data & Integrasi"],
  proAddons: ["PRO Addons", "Addon PRO"],
  whatsAppQrPlugin: ["WhatsApp QR Plugin", "Plugin WhatsApp QR"],
  darkMode: ["Dark Mode", "Mode Gelap"],
  lightMode: ["Light Mode", "Mode Terang"],
  expandSidebar: ["Expand", "Perluas"],
  addNewBot: ["Add New Bot", "Tambah Bot Baru"],
  callStatus: ["Call Status", "Status Panggilan"],
  deleteTheme: ["Delete Theme", "Hapus Tema"],
  availableInstaVariables: ["Available Variables", "Variabel Tersedia"],
  createMetaTemplate: ["Create Meta Template", "Buat Templat Meta"],
  kabnan: ["Kanban", "Kanban"],
};

let addedEn = 0, addedId = 0;
for (const k of Object.keys(add)) {
  if (!(k in en)) { en[k] = add[k][0]; addedEn++; }
  if (!(k in id)) { id[k] = add[k][1]; addedId++; }
}

// Polish: still-English values in Indonesian.json that are genuinely translatable
const polish = {
  error: "Kesalahan",
  errorResponse: "Kesalahan",
  errorDetails: "Detail Kesalahan",
  reset: "Atur Ulang",
  resetFilters: "Atur Ulang",
  resetApi: "Atur Ulang API",
  online: "Daring",
  username: "Nama Pengguna",
  timestamp: "Stempel Waktu",
};
let polished = 0;
for (const k of Object.keys(polish)) {
  if (k in id) { id[k] = polish[k]; polished++; }
}

fs.writeFileSync(enPath, JSON.stringify(en, null, 2), "utf8");
fs.writeFileSync(idPath, JSON.stringify(id, null, 2), "utf8");

console.log("EN keys:", enBefore, "->", Object.keys(en).length, "(added " + addedEn + ")");
console.log("ID keys:", idBefore, "->", Object.keys(id).length, "(added " + addedId + ")");
console.log("polished ID values:", polished);
console.log("match:", Object.keys(en).length === Object.keys(id).length);
