(function () {
  "use strict";

  function token() { return localStorage.getItem("wacrm_admin") || ""; }
  function onAdmin() { return /\/admin/.test(location.pathname + location.search + location.hash) && !!token(); }
  function api(path, opts) {
    opts = opts || {};
    opts.headers = opts.headers || {};
    opts.headers["Authorization"] = "Bearer " + token();
    return fetch(path, opts).then(function (r) { return r.json(); });
  }

  function css() {
    if (document.getElementById("cbp-mnt-css")) return;
    var s = document.createElement("style"); s.id = "cbp-mnt-css";
    s.textContent = [
      "#cbp-mnt-fab{position:fixed;left:16px;bottom:16px;z-index:9997;background:#0f172a;color:#fff;border:none;border-radius:10px;padding:10px 14px;font-size:.78rem;font-weight:700;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.2);font-family:Inter,'Segoe UI',sans-serif;display:flex;align-items:center;gap:6px}",
      "#cbp-mnt-fab:hover{background:#1e293b}",
      ".cbp-mnt-bd{display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9998;align-items:center;justify-content:center}",
      ".cbp-mnt-bd.show{display:flex}",
      ".cbp-mnt-modal{background:#fff;border-radius:14px;padding:24px;width:95%;max-width:640px;max-height:90vh;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,.25);font-family:Inter,'Segoe UI',sans-serif}",
      ".cbp-mnt-modal h3{font-size:1.05rem;font-weight:800;margin:0 0 2px;color:#0f172a}",
      ".cbp-mnt-modal .sub{font-size:.74rem;color:#64748b;margin-bottom:14px}",
      ".cbp-mnt-row{display:flex;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap}",
      ".cbp-mnt-modal input[type=number]{padding:8px 10px;border:1.5px solid #cbd5e1;border-radius:8px;font-size:.85rem;width:90px}",
      ".cbp-mnt-btn{padding:8px 16px;border-radius:9px;border:none;font-size:.78rem;font-weight:700;cursor:pointer;font-family:inherit}",
      ".cbp-mnt-btn.pri{background:#4f46e5;color:#fff}",
      ".cbp-mnt-btn.danger{background:#dc2626;color:#fff}",
      ".cbp-mnt-btn.ghost{background:#fff;color:#475569;border:1.5px solid #cbd5e1}",
      ".cbp-mnt-btn:disabled{opacity:.5;cursor:not-allowed}",
      ".cbp-mnt-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:6px;font-size:.78rem}",
      ".cbp-mnt-item .lbl{display:flex;align-items:center;gap:8px}",
      ".cbp-mnt-item .cnt{color:#64748b;font-size:.72rem;white-space:nowrap}",
      ".cbp-mnt-item .cnt b{color:#dc2626}",
      ".cbp-mnt-note{font-size:.72rem;color:#065f46;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;padding:8px 10px;margin-bottom:12px}",
      ".cbp-mnt-msg{font-size:.76rem;border-radius:8px;padding:9px 12px;margin:10px 0;display:none}",
      ".cbp-mnt-msg.s{display:block;background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0}",
      ".cbp-mnt-msg.e{display:block;background:#fef2f2;color:#991b1b;border:1px solid #fecaca}"
    ].join("");
    document.head.appendChild(s);
  }

  function msg(txt, typ) {
    var el = document.getElementById("cbp-mnt-msg"); if (!el) return;
    el.textContent = txt; el.className = "cbp-mnt-msg " + (typ === "s" ? "s" : "e");
  }

  function buildModal() {
    return '<h3>🧹 Maintenance / Reset Data</h3>' +
      '<div class="sub">Membersihkan chat lama & log saja. <b>Tidak menghapus</b> setelan, AI, bot, kontak, atau koneksi WA.</div>' +
      '<div class="cbp-mnt-note">🔒 Aman: hanya data lebih lama dari jumlah hari yang dipilih. Backup otomatis dibuat sebelum menghapus.</div>' +
      '<div class="cbp-mnt-row"><span style="font-size:.8rem;color:#334155">Hapus data lebih lama dari</span>' +
      '<input type="number" id="cbp-mnt-days" min="1" value="30"> <span style="font-size:.8rem;color:#334155">hari</span>' +
      '<button class="cbp-mnt-btn pri" onclick="__MNT.preview()">Cek jumlah</button></div>' +
      '<div id="cbp-mnt-list"></div>' +
      '<div id="cbp-mnt-msg" class="cbp-mnt-msg"></div>' +
      '<div style="display:flex;gap:10px;margin-top:14px">' +
      '<button id="cbp-mnt-del" class="cbp-mnt-btn danger" onclick="__MNT.run()" disabled>Backup & Hapus</button>' +
      '<button class="cbp-mnt-btn ghost" onclick="__MNT.close()">Tutup</button></div>';
  }

  function show() {
    css();
    var bd = document.getElementById("cbp-mnt-bd");
    if (!bd) {
      bd = document.createElement("div"); bd.id = "cbp-mnt-bd"; bd.className = "cbp-mnt-bd";
      var md = document.createElement("div"); md.className = "cbp-mnt-modal"; md.id = "cbp-mnt-modal";
      bd.appendChild(md); document.body.appendChild(bd);
      bd.addEventListener("click", function (e) { if (e.target === bd) __MNT.close(); });
    }
    document.getElementById("cbp-mnt-modal").innerHTML = buildModal();
    bd.classList.add("show");
  }

  window.__MNT = {
    open: function () { if (!token()) return alert("Login admin dulu"); show(); },
    close: function () { var b = document.getElementById("cbp-mnt-bd"); if (b) b.classList.remove("show"); },
    preview: function () {
      var days = parseInt(document.getElementById("cbp-mnt-days").value) || 30;
      var list = document.getElementById("cbp-mnt-list");
      list.innerHTML = '<div style="font-size:.76rem;color:#94a3b8;padding:8px">Memuat…</div>';
      document.getElementById("cbp-mnt-del").disabled = true;
      api("/api/admin/maintenance_preview?days=" + days).then(function (d) {
        if (!d.success) { list.innerHTML = ''; return msg(d.msg || "Gagal memuat", "e"); }
        var total = 0;
        list.innerHTML = d.data.map(function (r) {
          total += r.to_delete;
          return '<div class="cbp-mnt-item"><div class="lbl">' +
            '<input type="checkbox" class="cbp-mnt-cb" value="' + r.table + '" ' + (r.to_delete > 0 ? "checked" : "") + ' style="accent-color:#dc2626;width:15px;height:15px">' +
            '<span><b>' + r.label + '</b> <span style="color:#94a3b8;font-size:.68rem">(' + r.table + ')</span></span></div>' +
            '<span class="cnt"><b>' + r.to_delete.toLocaleString("id-ID") + '</b> / ' + r.total.toLocaleString("id-ID") + ' baris</span></div>';
        }).join("");
        msg(total > 0 ? ("Total " + total.toLocaleString("id-ID") + " baris bisa dihapus (lebih lama dari " + days + " hari).") : "Tidak ada data lama untuk dihapus.", "s");
        document.getElementById("cbp-mnt-del").disabled = total < 1;
      }).catch(function () { list.innerHTML = ''; msg("Gagal memuat", "e"); });
    },
    run: function () {
      var days = parseInt(document.getElementById("cbp-mnt-days").value) || 30;
      var tables = Array.prototype.slice.call(document.querySelectorAll(".cbp-mnt-cb:checked")).map(function (c) { return c.value; });
      if (!tables.length) return msg("Pilih minimal satu jenis data", "e");
      if (!confirm("Backup lalu HAPUS data lebih lama dari " + days + " hari untuk " + tables.length + " jenis data?\nSetelan, AI, bot, dan kontak TIDAK terhapus.")) return;
      var btn = document.getElementById("cbp-mnt-del"); btn.disabled = true; btn.textContent = "Memproses…";
      msg("⏳ Backup & menghapus…", "s");
      api("/api/admin/maintenance_cleanup", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days: days, tables: tables })
      }).then(function (d) {
        btn.textContent = "Backup & Hapus";
        if (!d.success) { btn.disabled = false; return msg(d.msg || "Gagal", "e"); }
        msg("✓ Selesai. " + (d.total_deleted || 0).toLocaleString("id-ID") + " baris dihapus. Backup: " + d.backup, "s");
        __MNT.preview();
      }).catch(function () { btn.disabled = false; btn.textContent = "Backup & Hapus"; msg("Gagal memproses", "e"); });
    }
  };

  function injectFab() {
    if (document.getElementById("cbp-mnt-fab")) { if (!onAdmin()) { var f = document.getElementById("cbp-mnt-fab"); if (f) f.remove(); } return; }
    if (!onAdmin()) return;
    css();
    var b = document.createElement("button"); b.id = "cbp-mnt-fab"; b.innerHTML = "🧹 Maintenance";
    b.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); __MNT.open(); });
    document.body.appendChild(b);
  }

  function init() {
    injectFab();
    setInterval(injectFab, 3000);
    new MutationObserver(injectFab).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState !== "loading") init(); else document.addEventListener("DOMContentLoaded", init);
})();
