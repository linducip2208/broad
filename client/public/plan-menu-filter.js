(function () {
  "use strict";

  var TOKEN = "";
  var _checked = false;
  var _plan = null;
  var _hiddenEls = [];

  // ── CSS untuk konsistensi font ──
  (function(){
    if(document.getElementById("cbp-pmf-css"))return;
    var s=document.createElement("style");s.id="cbp-pmf-css";
    s.textContent="#cbp-sb-menu,#cbp-ai-sb{font-family:Inter,Outfit,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif!important}";
    document.head.appendChild(s);
  })();

  function T() {
    return (
      localStorage.getItem("token") ||
      localStorage.getItem("userToken") ||
      localStorage.getItem("wacrm_user") ||
      ""
    );
  }
  function onUser() {
    return /\/user/.test(location.pathname + location.search) && !!T();
  }

  // Mapping: plan field → keyword yang di-scan di sidebar & halaman
  var FEATURE_MAP = [
    { field: "allow_tag", keywords: ["tag", "label", "chat tag"] },
    { field: "allow_note", keywords: ["note", "catatan", "chat note"] },
    { field: "allow_chatbot", keywords: ["chatbot", "bot", "ai chatbot", "buat chatbot"] },
    { field: "allow_api", keywords: ["rest api", "api key", "api"] },
    { field: "qr_account", keywords: ["qr connect", "wa qr", "whatsapp qr", "qr code", "scan qr"] },
    { field: "wa_warmer", keywords: ["warmer", "wa warmer", "warming"] },
    { field: "rest_api_qr", keywords: ["rest api qr"] },
    { field: "instagram_inbox", keywords: ["instagram", "insta", "ig", "instagram dm", "instagram comment"] },
    { field: "telegram_inbox", keywords: ["telegram", "tele"] },
    { field: "allow_wa_forms", keywords: ["wa form", "whatsapp form"] },
  ];

  function shouldHideFeature(field) {
    if (!_plan) return false;
    var val = _plan[field];
    return val === 0 || val === "0" || val === false || val === null || val === undefined;
  }

  function getDisabledFeatures() {
    var disabled = [];
    FEATURE_MAP.forEach(function (f) {
      if (shouldHideFeature(f.field)) {
        disabled.push(f);
      }
    });
    return disabled;
  }

  // Hapus semua hidden elements sebelumnya
  function unhideAll() {
    _hiddenEls.forEach(function (el) {
      if (el && el.parentNode) el.style.display = "";
    });
    _hiddenEls = [];
  }

  // Sembunyikan elemen sidebar & nav yang match keyword disabled features
  function hideDisabledMenus() {
    if (!_plan) return;
    unhideAll();
    window.__qrBroadcastAnchor = null;

    var disabled = getDisabledFeatures();

    // Cari di sidebar, drawer, nav
    var containers = document.querySelectorAll(
      ".MuiDrawer-paper, .MuiDrawer-root, [class*='sidebar'], [class*='Sidebar'], " +
      "[class*='drawer'], [class*='Drawer'], nav, [class*='left-panel']"
    );

    var allItems = [];
    if (containers.length > 0) {
      containers.forEach(function (ct) {
        var items = ct.querySelectorAll(
          "a, button, [role='menuitem'], [role='button'], " +
          ".MuiListItem-root, .MuiListItemButton-root, .MuiButtonBase-root, .MuiMenuItem-root, " +
          "li, [class*='menu-item'], [class*='nav-item']"
        );
        items.forEach(function (el) { allItems.push(el); });
      });
    }

    // Juga cari di seluruh halaman untuk link/button navigasi
    var allNavLinks = document.querySelectorAll("a, button");
    allNavLinks.forEach(function (el) {
      if (allItems.indexOf(el) < 0) allItems.push(el);
    });

    // ── Cari anchor untuk QR Broadcast (cari menu broadcast/campaign terakhir) ──
    var brdKeywords = ["broadcast", "broadcasts", "campaign", "campaigns", "kampanye", "siaran", "blast"];
    var lastBroadItem = null;
    allItems.forEach(function (el) {
      var txt = (el.textContent || "").toLowerCase().trim();
      for (var b = 0; b < brdKeywords.length; b++) {
        if (txt.indexOf(brdKeywords[b]) >= 0 && txt.length < 30) {
          // Cari sibling terakhir dalam container yang sama
          var parent = el.parentElement;
          if (parent) {
            var sibs = parent.children;
            if (sibs.length > 0) lastBroadItem = sibs[sibs.length - 1];
            else lastBroadItem = el;
          } else {
            lastBroadItem = el;
          }
          return;
        }
      }
    });
    if (lastBroadItem) {
      window.__qrBroadcastAnchor = lastBroadItem;
    }

    if (disabled.length === 0) return;
      allItems.forEach(function (el) {
        var txt = (el.textContent || "").toLowerCase().trim();
        if (!txt || txt.length < 1 || txt.length > 60) return;

        // Cek apakah teks match salah satu keyword
        for (var k = 0; k < feat.keywords.length; k++) {
          var kw = feat.keywords[k].toLowerCase();
          if (txt.indexOf(kw) >= 0) {
            // Pastikan ini elemen menu (bukan konten utama)
            var isInSidebar =
              el.closest(".MuiDrawer-paper") ||
              el.closest(".MuiDrawer-root") ||
              el.closest("[class*='sidebar']") ||
              el.closest("[class*='Sidebar']") ||
              el.closest("[class*='drawer']") ||
              el.closest("nav");

            // Hanya hide kalau di sidebar ATAU kalau elemen pendek (kemungkinan link navigasi)
            if (isInSidebar || txt.length < 30) {
              el.style.display = "none";
              _hiddenEls.push(el);
              break;
            }
          }
        }
      });
    });

    // ── Blok akses halaman via URL ────────────────────
    blockRestrictedPages(disabled);
  }

  // Redirect kalau user akses halaman terlarang via URL
  function blockRestrictedPages(disabled) {
    var q = location.search || "";
    var featuresToPages = {
      "qr_account": ["wa-qr-connect"],
      "allow_chatbot": ["chatbot"],
      "allow_tag": [],
      "allow_note": [],
      "wa_warmer": [],
      "instagram_inbox": ["insta"],
      "telegram_inbox": ["telegram"],
      "allow_wa_forms": [],
      "allow_qr_broadcast": ["qr-broadcast"],
      "allow_api": [],
      "rest_api_qr": [],
    };

    disabled.forEach(function (feat) {
      var pages = featuresToPages[feat.field] || [];
      pages.forEach(function (page) {
        if (q.indexOf("page=" + page) >= 0 || location.pathname.indexOf("/" + page) >= 0) {
          // Blokir — redirect ke dashboard
          if (window.__cbpBlocked) return;
          window.__cbpBlocked = true;
          location.replace("/user");
        }
      });
    });
  }

  async function fetchPlan() {
    if (_checked) return;
    TOKEN = T();
    if (!TOKEN) return;
    try {
      var res = await fetch("/api/user/get_me", {
        headers: { Authorization: "Bearer " + TOKEN },
      });
      var data = await res.json();
      if (data.success && data.data) {
        var plan = data.data.plan;
        if (typeof plan === "string") {
          try { plan = JSON.parse(plan); } catch (e) { plan = null; }
        }
        _plan = plan;
      }
    } catch (e) {}
    _checked = true;
  }

  async function run() {
    if (!onUser()) {
      _checked = false;
      _plan = null;
      unhideAll();
      window.__cbpBlocked = false;
      return;
    }
    await fetchPlan();
    hideDisabledMenus();
  }

  function init() {
    run();
    setTimeout(run, 2000);
    setTimeout(run, 5000);
    setInterval(function () {
      if (onUser()) {
        run();
      } else {
        _checked = false;
        _plan = null;
        unhideAll();
        window.__cbpBlocked = false;
      }
    }, 8000);
    new MutationObserver(function () {
      if (onUser()) run();
      else {
        _checked = false;
        _plan = null;
        unhideAll();
        window.__cbpBlocked = false;
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState !== "loading") init();
  else document.addEventListener("DOMContentLoaded", init);
})();
