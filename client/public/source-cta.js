(function () {
  "use strict";

  var DISMISS_KEY = "cbp_source_popup_dismissed";
  var SHOWN_KEY = "cbp_source_popup_shown";
  var DELAY = 5000;
  var PHONE = "6281296052010";
  var MSG = encodeURIComponent("Halo, saya tertarik beli source code ChatBalasPro. Bisa info harga & fitur lengkap?");

  if (sessionStorage.getItem(DISMISS_KEY)) return;
  if (document.getElementById("cbp-src-overlay")) return;

  function css() {
    var s = document.createElement("style"); s.id = "cbp-src-css";
    s.textContent = [
      "#cbp-src-overlay{position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;animation:cbpSrcFadeIn .3s ease}",
      "@keyframes cbpSrcFadeIn{from{opacity:0}to{opacity:1}}",
      "#cbp-src-box{background:#fff;border-radius:16px;padding:32px 36px;max-width:460px;width:92%;text-align:center;box-shadow:0 24px 80px rgba(0,0,0,.3);font-family:Inter,Outfit,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;animation:cbpSrcScaleIn .35s ease}",
      "@keyframes cbpSrcScaleIn{from{transform:scale(.9);opacity:0}to{transform:scale(1);opacity:1}}",
      "#cbp-src-box .cbp-src-icon{font-size:2.5rem;margin-bottom:10px}",
      "#cbp-src-box h3{font-size:1.1rem;font-weight:700;color:#0f172a;margin:0 0 6px}",
      "#cbp-src-box .cbp-src-desc{font-size:.82rem;color:#64748b;line-height:1.5;margin-bottom:20px}",
      "#cbp-src-box .cbp-src-tag{display:inline-block;padding:3px 10px;border-radius:6px;background:#f5f3ff;color:#7c3aed;font-size:.7rem;font-weight:600;margin-top:6px}",
      "#cbp-src-box .cbp-src-wa{display:inline-flex;align-items:center;gap:8px;padding:12px 28px;border-radius:12px;background:#25D366;color:#fff;text-decoration:none;font-size:.88rem;font-weight:600;transition:all .15s;box-shadow:0 4px 16px rgba(37,211,102,.3)}",
      "#cbp-src-box .cbp-src-wa:hover{background:#1da851;transform:translateY(-2px);box-shadow:0 8px 24px rgba(37,211,102,.4)}",
      "#cbp-src-box .cbp-src-close{display:block;margin:16px auto 0;background:none;border:none;color:#94a3b8;cursor:pointer;font-size:.8rem;transition:color .15s}",
      "#cbp-src-box .cbp-src-close:hover{color:#475569}",
    ].join("");
    document.head.appendChild(s);
  }

  function build() {
    var overlay = document.createElement("div"); overlay.id = "cbp-src-overlay";
    overlay.innerHTML =
      '<div id="cbp-src-box">' +
      '<div class="cbp-src-icon">🚀</div>' +
      '<h3>Ingin punya aplikasi seperti ini?</h3>' +
      '<div class="cbp-src-desc">Source code <b>ChatBalasPro</b> — WhatsApp CRM + AI + Broadcast + QR. Full akses, self-hosted.</div>' +
      '<a href="https://wa.me/' + PHONE + '?text=' + MSG + '" target="_blank" class="cbp-src-wa">💬 WhatsApp 081296052010</a>' +
      '<div class="cbp-src-tag">Whitelabel Ready · Self-Hosted</div>' +
      '<button class="cbp-src-close" onclick="document.getElementById(\'cbp-src-overlay\').remove();sessionStorage.setItem(\'' + DISMISS_KEY + '\',\'1\')">Tutup</button></div>';
    overlay.addEventListener("click", function(e) {
      if (e.target === overlay) { overlay.remove(); sessionStorage.setItem(DISMISS_KEY, "1"); }
    });
    return overlay;
  }

  css();
  setTimeout(function () {
    if (sessionStorage.getItem(DISMISS_KEY)) return;
    document.body.appendChild(build());
  }, DELAY);
})();
