(function(){"use strict";
var SECTION = "cbp-qrbc-root";
var TOKEN = "";
var DATA = { broadcasts: [], instances: [], phonebooks: [] };

function T() { return localStorage.getItem("token")||localStorage.getItem("userToken")||localStorage.getItem("wacrm_user")||""; }
function onUser() { return /\/user/.test(location.pathname+location.search) && !!T(); }

function api(url,method,body){
  method=method||"GET";
  var o={method:method,headers:{"Authorization":"Bearer "+TOKEN,"Content-Type":"application/json"}};
  if(body) o.body=JSON.stringify(body);
  return fetch(url,o).then(function(r){return r.json();}).catch(function(e){return{success:false,msg:e.message};});
}
function badge(s){var m={QUEUE:'queue',IN_PROGRESS:'progress',COMPLETED:'done',PAUSED:'paused',STOPPED:'stopped'};return'<span class="cbp-b cbp-b-'+(m[s]||'queue')+'">'+s+'</span>';}
function E(id){return document.getElementById(id);}

// ── Data Load ─────────────────────────────────────────────
function loadDash(){api("/api/qr_broadcast/dashboard").then(function(d){var el=E("cbp-stats");if(!el||!d.success)return;var dt=d.data;el.innerHTML='<div class="cbp-st cbp-st-b"><div class="cbp-st-l">Total</div><div class="cbp-st-v">'+(dt.total_campaigns||0)+'</div></div><div class="cbp-st cbp-st-a"><div class="cbp-st-l">Berjalan</div><div class="cbp-st-v">'+(dt.active_campaigns||0)+'</div></div><div class="cbp-st cbp-st-g"><div class="cbp-st-l">Terkirim</div><div class="cbp-st-v">'+(dt.total_messages_sent||0)+'</div></div><div class="cbp-st cbp-st-b"><div class="cbp-st-l">30 Hari</div><div class="cbp-st-v">'+(dt.thirty_days?.sent||0)+'</div></div>';});}
function loadList(){api("/api/qr_broadcast/get_all").then(function(d){DATA.broadcasts=d.success?(d.data||[]):[];renderList();});}
function loadInst(){api("/api/qr_broadcast/active_instances").then(function(d){DATA.instances=d.success?(d.data||[]):[];renderBulkForm();});}
function loadPb(){api("/api/phonebook/get_by_uid").then(function(d){DATA.phonebooks=d.success&&d.data?d.data:[];renderBulkForm();});}
function refresh(){loadDash();loadList();loadInst();loadPb();}

// ── Main UI ───────────────────────────────────────────────
function buildUI(){
  var root=E(SECTION);if(!root)return;
  root.innerHTML='<div class="cbp-box">'+
    '<div class="cbp-top"><h2 class="cbp-ht">📨 QR Broadcast <span class="cbp-sub">Unofficial WA — Round-Robin Multi-Instance</span></h2>'+
    '<button class="cbp-btn-bk" onclick="__CBP.back()">← Kembali</button></div>'+
    '<div class="cbp-sts" id="cbp-stats"></div>'+
    '<div class="cbp-tbar"><button class="cbp-tab sel" onclick="__CBP.tab(this,\'list\')">📋 Kampanye</button>'+
    '<button class="cbp-tab" onclick="__CBP.tab(this,\'create\')">✉️ Buat Baru</button></div>'+
    '<div id="cbp-list" class="cbp-card"></div>'+
    '<div id="cbp-create" class="cbp-card" style="display:none"></div>'+
  '</div>';
  setTimeout(function(){refresh();},200);
}

function renderList(){
  var el=E("cbp-list");if(!el)return;
  if(!DATA.broadcasts.length){el.innerHTML='<div class="cbp-no">Belum ada kampanye. Klik ✉️ Buat Baru untuk mulai.</div>';return;}
  var rows=DATA.broadcasts.map(function(r){
    var n=1;try{n=JSON.parse(r.instance_id).length;}catch(e){n=1;}
    var a=[];
    if(r.status==="IN_PROGRESS"||r.status==="QUEUE") a.push('<button class="cbp-xs cbp-w" onclick="__CBP.pause(\''+r.broadcast_id+'\')" title="Pause">⏸</button>');
    if(r.status==="PAUSED") a.push('<button class="cbp-xs cbp-ok" onclick="__CBP.resume(\''+r.broadcast_id+'\')" title="Resume">▶</button>');
    if(r.status!=="COMPLETED"&&r.status!=="STOPPED") a.push('<button class="cbp-xs cbp-d" onclick="__CBP.stop(\''+r.broadcast_id+'\')" title="Stop">⏹</button>');
    if(r.status==="COMPLETED"||r.status==="STOPPED") a.push('<button class="cbp-xs cbp-d" onclick="__CBP.del(\''+r.broadcast_id+'\')" title="Hapus">🗑</button>');
    a.push('<button class="cbp-xs cbp-g" onclick="__CBP.log(\''+r.broadcast_id+'\')" title="Log">📋</button>');
    return'<tr><td><b>'+r.title+'</b><div class="cbp-mu">'+r.phonebook_name+'</div></td><td>'+n+'</td><td>'+r.total_contacts+'</td><td>'+r.sent_count+'/<span style="color:#ef4444">'+r.failed_count+'</span></td><td>'+badge(r.status)+'</td><td style="font-size:11px">'+(r.createdAt||"").substring(0,10)+'</td><td><div class="cbp-row">'+a.join("")+'</div></td></tr>';
  }).join("");
  el.innerHTML='<div class="cbp-tbl"><table class="cbp-tbl-t"><thead><tr><th>Judul / Phonebook</th><th>Inst</th><th>Kontak</th><th>S/F</th><th>Status</th><th>Tgl</th><th>Aksi</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
}

// ── Bulk Create Form (inspired by Zender) ──────────────────
function renderBulkForm(){
  var el=E("cbp-create");if(!el)return;
  var ih=DATA.instances.length?DATA.instances.map(function(i){return'<label class="cbp-chk"><input type="checkbox" value="'+i.uniqueId+'"> '+(i.number||i.uniqueId)+' <span class="cbp-mu">('+(i.title||"")+')</span></label>';}).join(""):'<div style="padding:10px;color:#dc2626;font-size:13px">⚠ Tidak ada instance QR aktif. <a href="/user?page=wa-qr-connect" style="color:#4f46e5">Hubungkan WA</a> dulu.</div>';
  var po='<option value="">-- Pilih phonebook --</option>';
  DATA.phonebooks.forEach(function(p){po+='<option value="'+p.id+'" data-name="'+(p.name||"")+'">'+(p.name||p.id)+' ('+(p.contactCount||0)+')</option>';});

  el.innerHTML=
    '<div id="cbp-create-msg" class="cbp-msg"></div>'+

    // Row 1: Title + Type
    '<div class="cbp-g2"><div class="cbp-f"><label>Judul Kampanye</label><input type="text" id="cbp-title" placeholder="Promo Lebaran 2026"></div><div class="cbp-f"><label>Tipe Pesan</label><select id="cbp-type" onchange="__CBP.toggle()"><option value="text">Text</option><option value="image">Image</option><option value="video">Video</option><option value="audio">Audio</option><option value="document">Document</option></select></div></div>'+

    // Row 2: Instance multi-select + Phonebook
    '<div class="cbp-g2"><div class="cbp-f"><label>Akun WA (QR) — pilih multi untuk round-robin</label><div class="cbp-chk-box" id="cbp-inst-list">'+ih+'</div><div class="cbp-mu" style="margin-top:4px"><span id="cbp-chk-n">0</span> dipilih</div></div><div class="cbp-f"><label>Target: Phonebook</label><select id="cbp-phonebook" onchange="__CBP.pbChange()">'+po+'</select><div style="margin-top:10px"><label style="font-size:.7rem;color:#94a3b8;margin-bottom:4px">ATAU ketik nomor manual (1 per baris, +62...)</label><textarea id="cbp-manual-nums" placeholder="+628123456789&#10;+628987654321&#10;628567890123" style="min-height:70px;font-size:.78rem"></textarea></div></div></div>'+

    // Media URL (hidden for text)
    '<div class="cbp-f" id="cbp-url-grp" style="display:none"><label id="cbp-url-lbl">URL Media</label><div style="display:flex;gap:8px"><input type="text" id="cbp-url" placeholder="https://... atau upload file" style="flex:1"><input type="file" id="cbp-file" style="display:none" onchange="__CBP.filePicked()"><button type="button" class="cbp-btn-upload" onclick="document.getElementById(\'cbp-file\').click()">📎 Upload</button></div><div id="cbp-upload-status" class="cbp-mu" style="margin-top:4px"></div></div>'+

    // Message body
    '<div class="cbp-f"><label id="cbp-text-lbl">Pesan</label><textarea id="cbp-text" placeholder="Halo {{name}}, ada promo spesial..." style="min-height:90px"></textarea>'+
    '<div class="cbp-short">Shortcode: <code>{"{{name}}"}</code> <code>{"{{number}}"}</code> <code>{"{{var1}}"}</code> <code>{"{{var2}}"}</code> <code>{"{{var3}}"}</code> <code>{"{{var4}}"}</code> <code>{"{{var5}}"}</code></div>'+

    // Interval config
    '<hr style="margin:12px 0;border-color:#e2e8f0">'+
    '<div style="font-size:14px;font-weight:700;margin-bottom:10px">⚡ Interval Kirim</div>'+
    '<div class="cbp-g3"><div class="cbp-f"><label>Min Delay (detik)</label><input type="number" id="cbp-mind" value="5" min="1"></div><div class="cbp-f"><label>Max Delay (detik)</label><input type="number" id="cbp-maxd" value="15" min="1"></div><div class="cbp-f"><label>Batch Size</label><input type="number" id="cbp-bs" value="30" min="1"></div></div>'+
    '<div class="cbp-f"><label>Batch Delay (detik)</label><input type="number" id="cbp-bd" value="300" min="10" style="max-width:260px"></div>'+
    '<div class="cbp-f"><label>Schedule (opsional)</label><input type="datetime-local" id="cbp-sched"></div>'+
    '<hr style="margin:12px 0;border-color:#e2e8f0">'+
    '<div style="font-size:14px;font-weight:700;margin-bottom:6px">⏰ Jam Kirim (opsional)</div>'+
    '<div class="cbp-mu" style="margin-bottom:8px">Batasi broadcast hanya di jam tertentu. Di luar jam ini → otomatis pause.</div>'+
    '<div class="cbp-g2"><div class="cbp-f"><label>Mulai Kirim Jam</label><input type="time" id="cbp-wstart" placeholder="07:00"></div><div class="cbp-f"><label>Berhenti Kirim Jam</label><input type="time" id="cbp-wend" placeholder="21:00"></div></div>'+
    '<div class="cbp-mu" style="margin-top:2px">Kosongkan = kirim 24 jam nonstop. Bisa overnight: mulai 21:00, berhenti 07:00.</div>'+
    '<button class="cbp-btn cbp-btn-pri" onclick="__CBP.create()" style="margin-top:12px">🚀 Mulai Broadcast</button>';

  var cbs=el.querySelectorAll("#cbp-inst-list input[type=checkbox]");
  cbs.forEach(function(c){c.addEventListener("change",function(){E("cbp-chk-n").textContent=el.querySelectorAll("#cbp-inst-list input:checked").length;});});
}

// ── Actions ────────────────────────────────────────────────
var __CBP=window.__CBP={};

__CBP.tab=function(btn,t){
  document.querySelectorAll(".cbp-tab").forEach(function(x){x.classList.remove("sel");});
  btn.classList.add("sel");
  E("cbp-list").style.display=t==="list"?"":"none";
  E("cbp-create").style.display=t==="create"?"":"none";
};

__CBP.toggle=function(){
  var t=E("cbp-type").value,isText=t==="text";
  E("cbp-url-grp").style.display=isText?"none":"";
  E("cbp-url-lbl").textContent="URL "+t.charAt(0).toUpperCase()+t.slice(1)+" / Upload File";
  E("cbp-text-lbl").textContent=isText?"Pesan Teks":"Caption / Teks";
  // Reset upload status
  var st=E("cbp-upload-status");if(st)st.textContent="";
  E("cbp-file").value="";
  // Ubah accept file input sesuai tipe
  var fi=E("cbp-file");
  if(t==="image")fi.accept="image/*";
  else if(t==="video")fi.accept="video/*";
  else if(t==="audio")fi.accept="audio/*";
  else fi.accept="*/*";
};

__CBP.filePicked=function(){
  var fi=E("cbp-file"),st=E("cbp-upload-status");
  if(!fi.files||!fi.files.length){if(st)st.textContent="";return;}
  var f=fi.files[0];
  if(st)st.innerHTML='<span style="color:#f59e0b">⏳ Uploading '+f.name+'...</span>';
  var fd=new FormData();fd.append("file",f);
  fetch("/api/user/return_media_url",{method:"POST",headers:{"Authorization":"Bearer "+TOKEN},body:fd})
  .then(function(r){return r.json();})
  .then(function(d){
    if(d.success&&d.url){
      E("cbp-url").value=d.url;
      if(st)st.innerHTML='<span style="color:#10b981">✅ '+f.name+' berhasil diupload</span>';
    }else{
      if(st)st.innerHTML='<span style="color:#ef4444">❌ Upload gagal: '+(d.msg||"unknown")+'</span>';
    }
  }).catch(function(e){
    if(st)st.innerHTML='<span style="color:#ef4444">❌ Upload error</span>';
  });
};

__CBP.pbChange=function(){
  var sel=E("cbp-phonebook");if(!sel)return;
  if(sel.value) E("cbp-manual-nums").placeholder="(phonebook terpilih — isi ini untuk TAMBAHAN nomor saja)";
  else E("cbp-manual-nums").placeholder="+628123456789\n+628987654321\n628567890123";
};

__CBP.create=function(){
  var title=(E("cbp-title")||{}).value?.trim();
  var pbId=(E("cbp-phonebook")||{}).value;
  var sel=E("cbp-phonebook"),pbName=sel?.selectedOptions?.[0]?.dataset?.name||"";
  var msgType=(E("cbp-type")||{}).value||"text";
  var text=(E("cbp-text")||{}).value?.trim()||"";
  var url=(E("cbp-url")||{}).value?.trim()||"";
  var manualRaw=(E("cbp-manual-nums")||{}).value?.trim()||"";
  var sched=(E("cbp-sched")||{}).value||null;
  var minD=parseInt((E("cbp-mind")||{}).value)||5,maxD=parseInt((E("cbp-maxd")||{}).value)||15;
  var bSize=parseInt((E("cbp-bs")||{}).value)||30,bDelay=parseInt((E("cbp-bd")||{}).value)||300;
  var wStart=(E("cbp-wstart")||{}).value?.trim()||null;
  var wEnd=(E("cbp-wend")||{}).value?.trim()||null;

  var insIds=Array.from(document.querySelectorAll("#cbp-inst-list input:checked")).map(function(c){return c.value;});
  if(!title)return msg("Judul wajib diisi","e");
  if(!insIds.length)return msg("Pilih minimal 1 akun WA","e");

  // Manual numbers
  var manualNums=[];
  if(manualRaw){
    manualNums=manualRaw.split(/[\n,;]+/).map(function(n){return n.trim().replace(/[^0-9]/g,"");}).filter(function(n){return n.length>=6;});
  }

  if(!pbId&&!manualNums.length)return msg("Pilih phonebook atau isi nomor manual","e");

  var mc={};
  if(msgType==="text"){
    if(!text)return msg("Isi pesan wajib diisi","e");
    mc={text:text};
  }else{
    if(!url)return msg("URL media wajib diisi","e");
    var km={image:"imageUrl",video:"videoUrl",audio:"aacUrl",document:"docUrl"};
    mc[km[msgType]]=url;
    if(text)mc.caption=text;
    if(msgType==="document")mc.fileName=url.split("/").pop()||"file";
    if(msgType==="audio")mc.mimetype="audio/aac";
  }

  api("/api/qr_broadcast/add_new","POST",{
    title:title,instance_ids:insIds,
    phonebook:{id:pbId||"_manual",name:pbName||"Manual Input"},
    message_type:msgType,message_content:mc,
    manual_numbers:manualNums,
    min_delay:minD,max_delay:maxD,batch_size:bSize,batch_delay:bDelay,
    schedule:sched,
    work_active: !!(wStart&&wEnd), work_start:wStart, work_end:wEnd
  }).then(function(d){
    if(d.success){
      msg("Broadcast dibuat! "+d.data?.instances_used+" akun, "+d.data?.total_contacts+" kontak","s");
      ["cbp-title","cbp-text","cbp-url","cbp-manual-nums"].forEach(function(id){var e=E(id);if(e)e.value="";});
      E("cbp-sched").value="";refresh();
      __CBP.tab(document.querySelector(".cbp-tab"),"list");
    }else msg(d.msg,"e");
  });
};

__CBP.pause=function(id){if(!confirm("Pause?"))return;api("/api/qr_broadcast/change_status","POST",{broadcast_id:id,status:"PAUSED"}).then(refresh);};
__CBP.resume=function(id){api("/api/qr_broadcast/change_status","POST",{broadcast_id:id,status:"QUEUE"}).then(refresh);};
__CBP.stop=function(id){if(!confirm("Stop?"))return;api("/api/qr_broadcast/change_status","POST",{broadcast_id:id,status:"STOPPED"}).then(refresh);};
__CBP.del=function(id){if(!confirm("Hapus?"))return;api("/api/qr_broadcast/del_broadcast","POST",{broadcast_id:id}).then(function(){E("cbp-modal")?.classList.remove("show");refresh();});};

__CBP.log=function(id){
  api("/api/qr_broadcast/get_broadcast_logs","POST",{broadcast_id:id}).then(function(d){
    if(!d.success)return alert(d.msg);
    var h='<div class="cbp-sts" style="margin-bottom:12px"><div class="cbp-st cbp-st-b"><div class="cbp-st-l">Total</div><div class="cbp-st-v" style="font-size:1.1rem">'+d.summary.total+'</div></div><div class="cbp-st cbp-st-g"><div class="cbp-st-l">Sent</div><div class="cbp-st-v" style="font-size:1.1rem">'+d.summary.sent+'</div></div><div class="cbp-st cbp-st-r"><div class="cbp-st-l">Failed</div><div class="cbp-st-v" style="font-size:1.1rem">'+d.summary.failed+'</div></div><div class="cbp-st cbp-st-a"><div class="cbp-st-l">Pending</div><div class="cbp-st-v" style="font-size:1.1rem">'+d.summary.pending+'</div></div></div>';
    if(d.per_instance&&Object.keys(d.per_instance).length){h+='<div style="font-weight:700;font-size:13px;margin-bottom:6px">📱 Per Instance</div><table class="cbp-tbl-t" style="margin-bottom:14px"><thead><tr><th>Instance</th><th>Sent</th><th>Failed</th><th>Pending</th><th>Skipped</th></tr></thead><tbody>';Object.entries(d.per_instance).forEach(function(e){e[1].skipped=e[1].skipped||0;h+='<tr><td style="font-size:11px">'+e[0]+'</td><td>'+e[1].sent+'</td><td>'+e[1].failed+'</td><td>'+e[1].pending+'</td><td>'+e[1].skipped+'</td></tr>';});h+='</tbody></table>';}
    h+='<div style="font-weight:700;font-size:13px;margin-bottom:6px">📋 Detail Log</div><div class="cbp-tbl"><table class="cbp-tbl-t"><thead><tr><th>#</th><th>Kontak</th><th>Status</th><th>Instance</th><th>Error</th><th>Sent</th></tr></thead><tbody>';
    d.data.forEach(function(l,i){h+='<tr><td>'+(i+1)+'</td><td>'+(l.contact_name||l.contact_mobile)+'</td><td>'+badge(l.status)+'</td><td style="font-size:10px">'+(l.instance_id||"-")+'</td><td style="font-size:11px;max-width:160px;overflow:hidden">'+(l.error_message||"-")+'</td><td style="font-size:11px">'+(l.sent_at||"-")+'</td></tr>';});
    h+='</tbody></table></div>';
    modal(h);
  });
};

__CBP.back=function(){var r=E(SECTION);if(r)r.innerHTML="";if(__CBP._prev){__CBP._prev.style.display="";__CBP._prev=null;}var m=E("cbp-modal");if(m)m.classList.remove("show");};

function msg(txt,typ){var e=E("cbp-create-msg");if(!e)return;e.textContent=txt;e.className="cbp-msg cbp-m-"+typ;if(typ==="s")setTimeout(function(){e.className="cbp-msg"},4000);}
function modal(h){var m=E("cbp-modal");if(!m){m=document.createElement("div");m.id="cbp-modal";m.className="cbp-mdl";m.innerHTML='<div class="cbp-mdl-b"><button class="cbp-mdl-x" onclick="document.getElementById(\'cbp-modal\').classList.remove(\'show\')">&times;</button><div id="cbp-mdl-in"></div></div>';document.body.appendChild(m);}E("cbp-mdl-in").innerHTML=h;m.classList.add("show");}

// ── CSS ───────────────────────────────────────────────────
function css(){
  if(document.getElementById("cbp-css"))return;
  var s=document.createElement("style");s.id="cbp-css";
  s.textContent=[
    "#"+SECTION+"{font-family:'Inter','Segoe UI',sans-serif;color:#0f172a}",
    ".cbp-box{padding:6px 0}",
    ".cbp-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;flex-wrap:wrap;gap:8px}",
    ".cbp-ht{font-size:1.15rem;font-weight:700;margin:0}",
    ".cbp-sub{font-size:.7rem;color:#94a3b8;font-weight:400}",
    ".cbp-btn-bk{padding:6px 14px;border-radius:8px;border:1.5px solid #cbd5e1;background:#fff;font-size:.76rem;font-weight:600;cursor:pointer;color:#475569}",
    ".cbp-btn-bk:hover{background:#f1f5f9;border-color:#6366f1;color:#6366f1}",
    ".cbp-sts{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px;margin-bottom:14px}",
    ".cbp-st{background:#fff;border-radius:12px;padding:14px 16px;box-shadow:0 1px 4px rgba(0,0,0,.04)}",
    ".cbp-st-l{font-size:.65rem;font-weight:600;color:#94a3b8;text-transform:uppercase;letter-spacing:.04em}",
    ".cbp-st-v{font-size:1.4rem;font-weight:800;margin-top:1px}",
    ".cbp-st-b .cbp-st-v{color:#6366f1}.cbp-st-g .cbp-st-v{color:#10b981}.cbp-st-a .cbp-st-v{color:#f59e0b}.cbp-st-r .cbp-st-v{color:#ef4444}",
    ".cbp-tbar{display:flex;gap:4px;margin-bottom:14px;background:#fff;border-radius:10px;padding:5px;box-shadow:0 1px 3px rgba(0,0,0,.03)}",
    ".cbp-tab{padding:8px 16px;border-radius:7px;cursor:pointer;font-size:.76rem;font-weight:600;border:none;background:transparent;color:#64748b;transition:all .15s}",
    ".cbp-tab.sel{background:#6366f1;color:#fff}",
    ".cbp-tab:hover:not(.sel){color:#6366f1;background:rgba(99,102,241,.05)}",
    ".cbp-card{background:#fff;border-radius:14px;box-shadow:0 1px 6px rgba(0,0,0,.04);padding:22px;margin-bottom:12px;min-height:60px}",
    ".cbp-no{padding:30px;text-align:center;color:#94a3b8;font-size:.84rem}",
    ".cbp-tbl{overflow-x:auto}",
    ".cbp-tbl-t{width:100%;border-collapse:collapse}",
    ".cbp-tbl-t th{text-align:left;padding:9px 14px;font-size:.66rem;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:.04em;border-bottom:2px solid #f1f5f9}",
    ".cbp-tbl-t td{padding:10px 14px;font-size:.78rem;border-bottom:1px solid #f8fafc}",
    ".cbp-tbl-t tr:hover td{background:#f8fafc}",
    ".cbp-b{display:inline-block;padding:2px 9px;border-radius:20px;font-size:.66rem;font-weight:700}",
    ".cbp-b-queue{background:#fef3c7;color:#92400e}.cbp-b-progress{background:#dbeafe;color:#1e40af}.cbp-b-done{background:#d1fae5;color:#065f46}.cbp-b-paused{background:#fce7f3;color:#9d174d}.cbp-b-stopped{background:#fee2e2;color:#991b1b}",
    ".cbp-row{display:flex;gap:4px;flex-wrap:wrap}",
    ".cbp-xs{padding:3px 9px;font-size:.66rem;border-radius:6px;border:1.5px solid #e2e8f0;cursor:pointer;font-weight:600;background:#fff}",
    ".cbp-w{color:#d97706;border-color:#fcd34d}.cbp-w:hover{background:#fef3c7}",
    ".cbp-ok{color:#059669;border-color:#6ee7b7}.cbp-ok:hover{background:#d1fae5}",
    ".cbp-d{color:#dc2626;border-color:#fecaca}.cbp-d:hover{background:#fee2e2}",
    ".cbp-g{color:#6366f1;border-color:#c7d2fe}.cbp-g:hover{background:#eef2ff}",
    ".cbp-f{margin-bottom:12px}",
    ".cbp-f label{display:block;font-size:.73rem;font-weight:600;color:#475569;margin-bottom:4px}",
    ".cbp-f input,.cbp-f select,.cbp-f textarea{width:100%;padding:9px 12px;border:1.5px solid #e2e8f0;border-radius:9px;font-size:.8rem;transition:all .15s;font-family:inherit}",
    ".cbp-f input:focus,.cbp-f select:focus,.cbp-f textarea:focus{outline:none;border-color:#6366f1;box-shadow:0 0 0 3px rgba(99,102,241,.08)}",
    ".cbp-f textarea{min-height:60px;resize:vertical}",
    ".cbp-g2{display:grid;grid-template-columns:1fr 1fr;gap:12px}",
    ".cbp-g3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}",
    ".cbp-chk-box{max-height:200px;overflow-y:auto;border:1.5px solid #e2e8f0;border-radius:9px;padding:6px}",
    ".cbp-chk{display:flex;align-items:center;gap:7px;padding:5px 9px;border-radius:6px;cursor:pointer;font-size:.78rem;transition:background .1s}",
    ".cbp-chk:hover{background:#f1f5f9}",
    ".cbp-chk input[type=checkbox]{accent-color:#6366f1;width:15px;height:15px}",
    ".cbp-short{padding:6px 10px;background:#f8fafc;border-radius:8px;font-size:.68rem;color:#64748b;margin-top:4px;line-height:1.8}",
    ".cbp-short code{background:#e2e8f0;padding:1px 5px;border-radius:4px;font-size:.66rem;cursor:pointer}",
    ".cbp-short code:hover{background:#6366f1;color:#fff}",
    ".cbp-msg{padding:9px 14px;border-radius:9px;font-size:.73rem;margin-bottom:12px;display:none}",
    ".cbp-m-s{display:block;background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0}",
    ".cbp-m-e{display:block;background:#fef2f2;color:#991b1b;border:1px solid #fecaca}",
    ".cbp-btn{padding:9px 20px;border-radius:9px;font-size:.8rem;font-weight:600;cursor:pointer;border:none;transition:all .15s}",
    ".cbp-btn-pri{background:linear-gradient(135deg,#6366f1,#4f46e5);color:#fff}",
    ".cbp-btn-pri:hover{transform:translateY(-1px);box-shadow:0 6px 18px rgba(99,102,241,.25)}",
    ".cbp-mu{color:#94a3b8;font-size:.7rem}",
    ".cbp-mdl{display:none;position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.45);z-index:9999;align-items:center;justify-content:center}",
    ".cbp-mdl.show{display:flex}",
    ".cbp-mdl-b{background:#fff;border-radius:16px;padding:26px;max-width:900px;width:95%;max-height:85vh;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,.2)}",
    ".cbp-mdl-x{float:right;background:none;border:none;font-size:1.4rem;cursor:pointer;color:#94a3b8}",
    ".cbp-fab{position:fixed;bottom:28px;right:28px;width:56px;height:56px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#4f46e5);color:#fff;border:none;font-size:1.5rem;cursor:pointer;box-shadow:0 6px 20px rgba(99,102,241,.4);z-index:1000;display:flex;align-items:center;justify-content:center;transition:all .2s}",
    ".cbp-fab:hover{transform:scale(1.1)}",
    ".cbp-fab-lbl{position:fixed;bottom:34px;right:92px;background:#0f172a;color:#fff;padding:5px 12px;border-radius:8px;font-size:.72rem;font-weight:600;z-index:1000;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .2s}",
    ".cbp-fab:hover+.cbp-fab-lbl{opacity:1}",
    ".cbp-btn-upload{padding:9px 14px;border-radius:9px;border:1.5px solid #c7d2fe;background:#eef2ff;color:#4f46e5;font-size:.78rem;font-weight:600;cursor:pointer;white-space:nowrap;flex-shrink:0}",
    ".cbp-btn-upload:hover{background:#ddd6fe}",
    "@media(max-width:700px){.cbp-g2,.cbp-g3{grid-template-columns:1fr}}"
  ].join("");
  document.head.appendChild(s);
}

// ── Activate ───────────────────────────────────────────────
function activate(){
  TOKEN=T();if(!TOKEN){alert("Silakan login dulu di /user");return;}
  var c=document.querySelector("main")||document.querySelector('[role="main"]')||document.querySelector(".MuiContainer-root")||document.querySelector("#root");
  if(!c){alert("Halaman belum siap, refresh lalu coba lagi.");return;}
  __CBP._prev=c;
  Array.from(c.children).forEach(function(ch){if(ch.id!==SECTION)ch.style.display="none";});
  var sec=E(SECTION);if(!sec){sec=document.createElement("div");sec.id=SECTION;c.appendChild(sec);}
  css();buildUI();
}

// ── Inject sidebar menu item ──────────────────────────────
var _sidebarInjected = false;
function injectSidebarMenu() {
  if (_sidebarInjected) return;
  if (document.getElementById("cbp-sb-menu")) { _sidebarInjected = true; return; }

  // Cari sidebar list — ambil MuiList-root terbesar (pasti sidebar utama)
  var lists = document.querySelectorAll(".MuiList-root");
  var best = null, max = 0;
  lists.forEach(function(l){ var c = l.querySelectorAll("li, [role='menuitem'], a").length; if (c > max) { max = c; best = l; } });

  if (best) {
    var ni = document.createElement("div"); ni.id = "cbp-sb-menu";
    ni.style.cssText = "display:flex;align-items:center;gap:10px;padding:8px 16px;cursor:pointer;border-radius:8px;font-size:.82rem;font-weight:500;color:#6366f1;margin:2px 8px;transition:all .15s";
    ni.innerHTML = '<span style="font-size:1.2rem;flex-shrink:0">📨</span><span>QR Broadcast</span>';
    ni.addEventListener("mouseenter", function(){ this.style.background = "#eef2ff"; });
    ni.addEventListener("mouseleave", function(){ this.style.background = "transparent"; });
    ni.addEventListener("click", function(e){ e.preventDefault(); e.stopPropagation(); activate(); });
    best.appendChild(ni);
    _sidebarInjected = true;
  }
}

function injectButtons(){
  // Inject ke sidebar
  injectSidebarMenu();
}

function boot(){TOKEN=T();if(!TOKEN||!onUser()){_sidebarInjected=false;return;}css();injectButtons();}
function init(){boot();setTimeout(boot,2000);setTimeout(boot,5000);setInterval(function(){if(T()&&onUser())injectButtons();else _sidebarInjected=false;},8000);new MutationObserver(function(){if(T()&&onUser())injectButtons();else _sidebarInjected=false;}).observe(document.body,{childList:true,subtree:true});}
if(document.readyState!=="loading")init();else document.addEventListener("DOMContentLoaded",init);
})();
