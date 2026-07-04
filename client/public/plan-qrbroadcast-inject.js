(function () {
  "use strict";

  var SECTION_ID = "cbp-qrbc-section";
  var QRBC_ENABLED = false;
  var injectedOnce = false;

  function isManagePlans() {
    var p = location.pathname + location.search + location.hash;
    return /\/admin/.test(p) && /manage-plans/.test(p);
  }

  function style() {
    if (document.getElementById("cbp-qrbc-style")) return;
    var s = document.createElement("style");
    s.id = "cbp-qrbc-style";
    s.textContent = [
      "#" + SECTION_ID + "{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;margin:6px 0;border:1px solid #e2e8f0;border-radius:12px;background:#fff;font-family:Inter,Outfit,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;transition:all .15s}",
      "#" + SECTION_ID + ":hover{border-color:#cbd5e1;box-shadow:0 2px 8px rgba(0,0,0,.04)}",
      "#" + SECTION_ID + " .cbp-l{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:#0f172a}",
      "#" + SECTION_ID + " .cbp-desc{font-size:11px;color:#64748b;margin-top:2px}",
      ".cbp-qrbc-switch{position:relative;display:inline-block;width:44px;height:24px;flex-shrink:0}",
      ".cbp-qrbc-switch input{opacity:0;width:0;height:0}",
      ".cbp-qrbc-switch .slider{position:absolute;cursor:pointer;top:0;left:0;right:0;bottom:0;background:#cbd5e1;border-radius:24px;transition:.25s}",
      ".cbp-qrbc-switch .slider::before{content:'';position:absolute;height:18px;width:18px;left:3px;bottom:3px;background:#fff;border-radius:50%;transition:.25s}",
      ".cbp-qrbc-switch input:checked + .slider{background:#7c3aed}",
      ".cbp-qrbc-switch input:checked + .slider::before{transform:translateX(20px)}",
    ].join("");
    document.head.appendChild(s);
  }

  function findPlanDialog() {
    var dialogs = document.querySelectorAll(".MuiDialog-root");
    for (var i = 0; i < dialogs.length; i++) {
      var dg = dialogs[i];
      if (dg.offsetParent === null && getComputedStyle(dg).display === "none") continue;
      // Plan dialog: has text fields (title, description) but NOT password field
      var inputs = dg.querySelectorAll('input[type="text"], textarea');
      var hasPassword = dg.querySelector('input[type="password"]');
      if (inputs.length >= 2 && !hasPassword) return dg;
    }
    return null;
  }

  function buildToggle() {
    var div = document.createElement("div");
    div.id = SECTION_ID;
    div.innerHTML =
      '<div>' +
        '<div class="cbp-l">📢 QR Broadcast</div>' +
        '<div class="cbp-desc">Izinkan user membuat broadcast via QR instance</div>' +
      '</div>' +
      '<label class="cbp-qrbc-switch">' +
        '<input type="checkbox" id="cbp-qrbc-check" ' + (QRBC_ENABLED ? "checked" : "") + '>' +
        '<span class="slider"></span>' +
      '</label>';
    return div;
  }

  function injectIntoDialog() {
    var dialog = findPlanDialog();
    if (!dialog) return;

    if (dialog.querySelector("#" + SECTION_ID)) return;

    // Find save button area
    var saveBtn = null;
    var btns = dialog.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      var text = (btns[i].textContent || "").toLowerCase();
      if (text.indexOf("save") >= 0 || text.indexOf("simpan") >= 0 || text.indexOf("add") >= 0 || text.indexOf("tambah") >= 0) {
        saveBtn = btns[i];
        break;
      }
    }
    if (!saveBtn) {
      for (var j = 0; j < btns.length; j++) {
        if (btns[j].className.indexOf("MuiButton-fullWidth") >= 0) {
          saveBtn = btns[j];
          break;
        }
      }
    }
    if (!saveBtn) return;

    // Insert toggle before save button
    var sec = buildToggle();
    saveBtn.parentNode.insertBefore(sec, saveBtn);

    // Listen for toggle change
    var check = sec.querySelector("#cbp-qrbc-check");
    check.addEventListener("change", function () {
      QRBC_ENABLED = check.checked;
    });

    injectedOnce = true;
  }

  // ── Intercept fetch to inject allow_qr_broadcast into plan save payload ──
  var origFetch = window.fetch;
  window.fetch = function (url, options) {
    options = options || {};
    var body = options.body;

    if (typeof body === "string" && (url.indexOf("/api/admin/add_plan") >= 0 || url.indexOf("/api/admin/update_plan_data") >= 0)) {
      try {
        var payload = JSON.parse(body);
        payload.allow_qr_broadcast = QRBC_ENABLED ? 1 : 0;
        options.body = JSON.stringify(payload);
      } catch (e) {}
    }

    return origFetch.call(this, url, options);
  };

  function boot() {
    if (!isManagePlans()) { injectedOnce = false; return; }
    style();
    injectIntoDialog();
  }

  function start() {
    boot();
    new MutationObserver(function () { boot(); }).observe(document.body, { childList: true, subtree: true });
    setInterval(boot, 1500);
  }

  if (document.readyState !== "loading") start();
  else document.addEventListener("DOMContentLoaded", start);
})();
