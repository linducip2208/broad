(function () {
  "use strict";

  var SECTION_ID = "cbp-exp-section";
  var USERS = {};
  var loadedOnce = false;
  var lastEditId = null;
  var injectedForId = null;
  var pendingDate = "";

  function token() {
    return localStorage.getItem("wacrm_admin") || "";
  }
  function isManageUsers() {
    var p = location.pathname + location.search + location.hash;
    return /\/admin/.test(p) && /manage-users/.test(p) && !!token();
  }
  function api(path, opts) {
    opts = opts || {};
    opts.headers = opts.headers || {};
    opts.headers["Authorization"] = "Bearer " + token();
    return fetch(path, opts).then(function (r) { return r.json(); });
  }

  function style() {
    if (document.getElementById("cbp-exp-style")) return;
    var s = document.createElement("style");
    s.id = "cbp-exp-style";
    s.textContent = [
      "#" + SECTION_ID + "{margin:4px 0 4px;padding:14px;border:1.5px dashed #c7d2fe;border-radius:10px;background:#f5f7ff;font-family:'Inter','Segoe UI',sans-serif}",
      "#" + SECTION_ID + " .cbp-l{display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;color:#4338ca;margin-bottom:8px}",
      "#" + SECTION_ID + " .cbp-cur{font-size:12px;color:#64748b;margin-bottom:8px}",
      "#" + SECTION_ID + " .cbp-cur b{color:#0f172a}",
      "#" + SECTION_ID + " input[type=date]{width:100%;padding:9px 11px;border:1.5px solid #c7d2fe;border-radius:8px;font-size:13.5px;background:#fff}",
      "#" + SECTION_ID + " input[type=date]:focus{outline:none;border-color:#6366f1;box-shadow:0 0 0 3px rgba(99,102,241,.12)}",
      "#" + SECTION_ID + " .cbp-q{display:flex;gap:5px;flex-wrap:wrap;margin-top:8px}",
      "#" + SECTION_ID + " .cbp-q button{padding:5px 9px;font-size:11.5px;border:1.5px solid #c7d2fe;background:#fff;border-radius:7px;cursor:pointer;font-weight:600;color:#4f46e5}",
      "#" + SECTION_ID + " .cbp-q button:hover{background:#eef2ff}",
      "#" + SECTION_ID + " .cbp-hint{font-size:11px;color:#94a3b8;margin-top:8px}"
    ].join("");
    document.head.appendChild(s);
  }

  function tsToDate(ts) {
    var n = parseInt(ts, 10);
    if (!ts || isNaN(n)) return null;
    return new Date(n);
  }
  function dateForInput(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function fetchUsers(cb) {
    api("/api/admin/get_users").then(function (j) {
      if (j && j.data) {
        USERS = {};
        j.data.forEach(function (u) { USERS[u.id] = u; });
        loadedOnce = true;
      }
      cb && cb();
    }).catch(function () { cb && cb(); });
  }

  function updateRowChip(id, ts) {
    var row = document.querySelector('.MuiDataGrid-row[data-id="' + id + '"]');
    if (!row) return;
    var cell = row.querySelector('[data-field="planExpire"] .MuiChip-label');
    if (cell) {
      var d = tsToDate(ts);
      if (d) cell.textContent = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
    }
  }

  function buildSection(user) {
    style();
    var d = tsToDate(user && user.plan_expire);
    var sec = document.createElement("div");
    sec.id = SECTION_ID;
    sec.innerHTML =
      '<div class="cbp-l">📅 Masa Aktif Plan (Plan Expires)</div>' +
      '<div class="cbp-cur">' + (d
        ? "Berakhir saat ini: <b>" + d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" }) + "</b>"
        : "Masa aktif: <b>belum diset</b>") + '</div>' +
      '<input type="date" id="cbp-exp-date">' +
      '<div class="cbp-q">' +
      '<button type="button" data-m="1">+1 bln</button><button type="button" data-m="2">+2 bln</button><button type="button" data-m="3">+3 bln</button><button type="button" data-m="6">+6 bln</button><button type="button" data-m="12">+1 thn</button>' +
      '</div>' +
      '<div class="cbp-hint">Pilih tanggal lalu klik <b>Update User</b> untuk menyimpan sekaligus.</div>';

    var input = sec.querySelector("#cbp-exp-date");
    input.value = pendingDate || (d ? dateForInput(d) : "");
    input.addEventListener("input", function () { pendingDate = input.value; });

    sec.querySelectorAll(".cbp-q button").forEach(function (b) {
      b.addEventListener("click", function (e) {
        e.preventDefault(); e.stopPropagation();
        var months = parseInt(b.dataset.m, 10);
        var base = (d && d.getTime() > Date.now()) ? new Date(d.getTime()) : new Date();
        base.setMonth(base.getMonth() + months);
        input.value = dateForInput(base);
        pendingDate = input.value;
      });
    });
    return sec;
  }

  function findEditDialog() {
    var dialogs = document.querySelectorAll(".MuiDialog-root");
    for (var i = 0; i < dialogs.length; i++) {
      var dg = dialogs[i];
      if (dg.offsetParent === null && getComputedStyle(dg).display === "none") continue;
      if (dg.querySelector('input[type="password"]')) return dg;
    }
    return null;
  }

  function hookSaveButton(dialog) {
    var btns = dialog.querySelectorAll("button");
    var target = null;
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].className.indexOf("MuiButton-fullWidth") >= 0) target = btns[i];
    }
    if (!target) target = btns[btns.length - 1];
    if (!target || target.dataset.cbpHooked) return;
    target.dataset.cbpHooked = "1";
    target.addEventListener("click", function () {
      var val = pendingDate;
      var id = lastEditId;
      if (!val || !id || !USERS[id]) return;
      api("/api/admin/set_plan_expire", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uid: USERS[id].uid, expire: val })
      }).then(function (data) {
        if (data && data.success) {
          USERS[id].plan_expire = String(data.plan_expire);
          updateRowChip(id, data.plan_expire);
        }
      }).catch(function () {});
    }, true);
  }

  function injectIntoDialog() {
    var dialog = findEditDialog();
    if (!dialog) { injectedForId = null; return; }

    if (injectedForId !== lastEditId) {
      pendingDate = "";
      injectedForId = lastEditId;
      var old = dialog.querySelector("#" + SECTION_ID);
      if (old) old.remove();
    }

    if (!dialog.querySelector("#" + SECTION_ID)) {
      var user = USERS[lastEditId] || {};
      var btns = dialog.querySelectorAll("button");
      var saveBtn = null;
      for (var i = 0; i < btns.length; i++) {
        if (btns[i].className.indexOf("MuiButton-fullWidth") >= 0) saveBtn = btns[i];
      }
      if (!saveBtn) return;
      var sec = buildSection(user);
      saveBtn.parentNode.insertBefore(sec, saveBtn);
    }
    hookSaveButton(dialog);
  }

  function trackRowClicks() {
    document.addEventListener("click", function (e) {
      var row = e.target.closest && e.target.closest(".MuiDataGrid-row[data-id]");
      if (row) lastEditId = row.getAttribute("data-id");
    }, true);
  }

  function boot() {
    if (!isManageUsers()) return;
    style();
    if (!loadedOnce) fetchUsers();
    injectIntoDialog();
  }

  function start() {
    trackRowClicks();
    boot();
    new MutationObserver(function () { boot(); }).observe(document.body, { childList: true, subtree: true });
    setInterval(boot, 1200);
  }

  if (document.readyState !== "loading") start();
  else document.addEventListener("DOMContentLoaded", start);
})();
