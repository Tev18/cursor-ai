// Cursor AI device tracker: a small Cloudflare Worker + D1 database. Only the owner can open the dashboard.
//
//   POST /ping          the app reports itself once a minute (public; it can only write its own row)
//   GET  /admin         the dashboard page (the page itself holds no data; it asks for your admin key)
//   GET  /api/devices   (admin key)  everyone who ever used the app
//   POST /api/block     (admin key)  {id, blocked, message?}  switch a device off/on
//   POST /api/whitelist (admin key)  {on}                             new devices need your approval (default) / are allowed automatically
//   GET  /api/devices also returns key: {set, last4}              (the key itself is never sent back to the page)
//   POST /api/key       (admin key)  {key}                        the Claude API key every approved device uses (empty = remove)
//   POST /api/nickname  (admin key)  {id, nickname}               your own label for a device (empty = remove)
//   POST /api/forget    (admin key)  {id}                     delete a device's row
//
// Bindings (Settings -> Bindings / Variables): DB = D1 database, ADMIN_KEY = a long secret you choose.
// Never stored: screenshots, answers, prompts, IP addresses. The one API key you set in the dashboard is stored here and is
// sent only to devices you have approved (see /ping).

const ONLINE_MS = 150000;   // heard from within 2.5 min = online
const USING_MS = 300000;    // took a capture within 5 min = using it right now

const SCHEMA = `CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, name TEXT, display_name TEXT, platform TEXT, version TEXT,
  first_seen INTEGER, last_seen INTEGER, captures INTEGER DEFAULT 0, last_capture INTEGER DEFAULT 0,
  blocked INTEGER DEFAULT 0, block_message TEXT DEFAULT '', nickname TEXT DEFAULT '', pending INTEGER DEFAULT 0)`;
const PENDING_MESSAGE = "Waiting for the owner to approve this device. Send them your name and Device ID.";

const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] || 0) ^ (eb[i] || 0);
  return diff === 0;
}
function isAdmin(request, env) {
  const key = env.ADMIN_KEY;
  if (typeof key !== "string" || key.length < 12) return false;    // refuse to run with a weak/missing key
  return safeEqual((request.headers.get("authorization") || "").replace(/^Bearer /, ""), key);
}
const clip = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n) : "");

// Whitelist mode (default ON): a device that reports for the first time is blocked until the owner approves it.
async function whitelistOn(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'whitelist'").first();
  return !row || row.value !== "0";
}

// GitHub's build machines (runnervm..., ip-10-0-1-2) run the app during releases; they are not people, so they are
// never recorded, and any rows they left behind are removed.
const BUILD_MACHINE = /^(runnervm|runner-|ip-\d+-\d+-\d+-\d+)/i;
const BUILD_MACHINE_SQL = "DELETE FROM devices WHERE lower(name) LIKE 'runnervm%' OR lower(name) LIKE 'runner-%' OR name GLOB 'ip-[0-9]*-[0-9]*-[0-9]*-[0-9]*'";

let ready = false;
// The picture or GIF shown instead of "ACCESS DENIED" on blocked devices. Stored as base64 text in settings (a D1 row holds 2 MB).
const DENY_MAX = 1_200_000;   // bytes of the file itself
function sniff(b) {           // -> [mime, extension] from the first bytes, or null
  const h = (...a) => a.every((v, i) => b[i] === v);
  if (h(0x89, 0x50, 0x4e, 0x47)) return ["image/png", "png"];
  if (h(0xff, 0xd8, 0xff)) return ["image/jpeg", "jpg"];
  if (h(0x47, 0x49, 0x46, 0x38)) return ["image/gif", "gif"];
  if (h(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return ["image/webp", "webp"];
  return null;
}
const ID_RE = /^[0-9a-f]{12}$/;
async function getSetting(env, k) { const r = await env.DB.prepare("SELECT value FROM settings WHERE key = ?1").bind(k).first(); return r ? r.value : null; }
async function putSetting(env, k, v) {
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2").bind(k, v).run();
}
async function delSetting(env, k) { await env.DB.prepare("DELETE FROM settings WHERE key = ?1").bind(k).run(); }
function parseMeta(v) { try { const m = JSON.parse(v || ""); return m && m.v ? m : null; } catch { return null; } }

// Which devices an upload or key applies to: null = the default (everyone without their own); a list = just those devices.
function parseIds(b) {
  if (b.ids === undefined || b.ids === null) return null;
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))] : [];
  if (!ids.length || ids.length > 1000 || !ids.every((id) => ID_RE.test(id))) throw new Error("bad ids");
  return ids;
}

// Denied picture: a device's own picture, else the default, else none (the app shows the red ACCESS DENIED text).
// The files live once each under img:<version>, so selecting many devices does not copy them.
async function denyInfo(env, id) {
  if (id) { const own = parseMeta(await getSetting(env, "deny_meta:" + id)); if (own) return own; }
  return parseMeta(await getSetting(env, "deny_meta"));
}
async function migrateLegacy(env) {   // v1.3.0 kept one picture under deny_img
  const old = await getSetting(env, "deny_img"), m = parseMeta(await getSetting(env, "deny_meta"));
  if (old !== null) { if (m && (await getSetting(env, "img:" + m.v)) === null) await putSetting(env, "img:" + m.v, old); await delSetting(env, "deny_img"); }
}
async function gcMedia(env) {   // drop pictures that nothing points at any more
  const { results: metas } = await env.DB.prepare("SELECT value FROM settings WHERE key = 'deny_meta' OR key LIKE 'deny_meta:%'").all();
  const used = new Set(metas.map((r) => (parseMeta(r.value) || {}).v));
  const { results: imgs } = await env.DB.prepare("SELECT key FROM settings WHERE key LIKE 'img:%'").all();
  for (const r of imgs) if (!used.has(r.key.slice(4))) await delSetting(env, r.key);
}

const KEY_RE = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;
// API key: a device's own, else the default.
async function getKey(env, id) {
  return (id && (await getSetting(env, "api_key:" + id))) || (await getSetting(env, "api_key")) || "";
}

async function keyInfo(env) {
  const k = (await getSetting(env, "api_key")) || "";
  return { set: !!k, last4: k ? k.slice(-4) : "" };
}

async function ensureSchema(env) {
  if (ready) return;
  await env.DB.prepare(SCHEMA).run();
  // Older deployments have the table without the nickname column: add it once.
  const { results } = await env.DB.prepare("PRAGMA table_info(devices)").all();
  if (!results.some((c) => c.name === "nickname")) {
    await env.DB.prepare("ALTER TABLE devices ADD COLUMN nickname TEXT DEFAULT ''").run();
  }
  if (!results.some((c) => c.name === "pending")) {
    await env.DB.prepare("ALTER TABLE devices ADD COLUMN pending INTEGER DEFAULT 0").run();
  }
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)").run();
  ready = true;
}

async function handle(request, env, now = Date.now()) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "GET" && (path === "/admin" || path === "/")) {
    return new Response(ADMIN_HTML, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self'" } });
  }
  await ensureSchema(env);

  if (request.method === "GET" && path === "/deny") {   // public: a denied picture (the version in the URL makes it cacheable forever)
    await migrateLegacy(env);
    const v = String(url.searchParams.get("v") || "");
    const data = /^[0-9a-z]{1,24}$/.test(v) ? await getSetting(env, "img:" + v) : null;
    const metas = data !== null && (await env.DB.prepare("SELECT value FROM settings WHERE key = 'deny_meta' OR key LIKE 'deny_meta:%'").all()).results;
    const meta = metas && metas.map((r) => parseMeta(r.value)).find((m) => m && m.v === v);
    if (!meta) return new Response("none", { status: 404, headers: { "cache-control": "no-store" } });
    const bin = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    return new Response(bin, { headers: { "content-type": meta.mime, "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
  }
  if (request.method === "POST" && path === "/ping") {
    let b;
    try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
    const id = String(b && b.id || "");
    if (!/^[0-9a-f]{12}$/.test(id)) return json({ error: "bad id" }, 400);
    if (BUILD_MACHINE.test(clip(b.name, 60))) return json({ allowed: true, message: "" });   // ignored, not stored
    const captures = Number.isInteger(b.captures) && b.captures >= 0 ? Math.min(b.captures, 1e9) : 0;
    const lastCapture = Number.isFinite(b.last_capture) && b.last_capture > 0 ? Math.min(Math.round(b.last_capture * 1000), now) : 0;
    const newbie = await whitelistOn(env);   // only applies if this id is new: existing rows keep their own state
    await env.DB.prepare(
      `INSERT INTO devices (id, name, display_name, platform, version, first_seen, last_seen, captures, last_capture, blocked, pending, block_message)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8, ?9, ?9, ?10)
       ON CONFLICT(id) DO UPDATE SET name = ?2, display_name = ?3, platform = ?4, version = ?5, last_seen = ?6,
         captures = MAX(devices.captures, ?7), last_capture = MAX(devices.last_capture, ?8)`)
      .bind(id, clip(b.name, 60), clip(b.display_name, 40), clip(b.platform, 20), clip(b.version, 20), now, captures, lastCapture,
            newbie ? 1 : 0, newbie ? PENDING_MESSAGE : "").run();
    const row = await env.DB.prepare("SELECT blocked, pending, block_message FROM devices WHERE id = ?1").bind(id).first();
    const reply = { allowed: !(row && row.blocked), message: (row && row.block_message) || "" };
    if (row && row.pending) reply.pending = true;     // waiting for the owner's approval (whitelist mode)
    if (reply.allowed) reply.key = await getKey(env, id);   // only approved, unblocked devices ever receive a key (their own, else the default)
    else { const dm = await denyInfo(env, id); if (dm) reply.deny = { v: dm.v, type: dm.type }; }   // picture to show instead of the red text
    return json(reply);
  }

  if (path.startsWith("/api/")) {
    if (!isAdmin(request, env)) return json({ error: "unauthorized" }, 401);
    if (request.method === "GET" && path === "/api/devices") {
      await env.DB.prepare(BUILD_MACHINE_SQL).run();
      const { results } = await env.DB.prepare("SELECT * FROM devices ORDER BY last_seen DESC LIMIT 1000").all();
      const own = { key: new Map(), deny: new Map() };
      for (const r of (await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'api_key:%'").all()).results) own.key.set(r.key.slice(8), r.value.slice(-4));
      for (const r of (await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'deny_meta:%'").all()).results) {
        const m = parseMeta(r.value); if (m) own.deny.set(r.key.slice(10), { v: m.v, type: m.type });
      }
      const devices = results.map((d) => ({ ...d, blocked: !!d.blocked, pending: !!d.pending,
        own_key: own.key.has(d.id) ? own.key.get(d.id) : null, own_deny: own.deny.get(d.id) || null,
        online: now - d.last_seen < ONLINE_MS, using: d.last_capture > 0 && now - d.last_capture < USING_MS }));
      return json({ now, devices, online: devices.filter((d) => d.online).length, total: devices.length,
        waiting: devices.filter((d) => d.pending).length, whitelist: await whitelistOn(env), key: await keyInfo(env), deny: await denyInfo(env, "") });
    }
    if (request.method === "POST" && path === "/api/deny") {
      let b, ids;
      try { b = await request.json(); ids = parseIds(b); } catch { return json({ error: "bad request" }, 400); }
      await migrateLegacy(env);
      const data = String(b.data || "");
      const names = ids ? ids.map((id) => "deny_meta:" + id) : ["deny_meta"];
      if (!data) {   // back to the default (for chosen devices) or to the red text (for the default)
        for (const n of names) await delSetting(env, n);
        await gcMedia(env);
        return json({ ok: true });
      }
      let bytes;
      try { bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)); } catch { return json({ error: "That file could not be read." }, 400); }
      if (bytes.length > DENY_MAX) return json({ error: "Too big. The limit is 1.2 MB: shrink the picture or GIF first." }, 400);
      const kind = sniff(bytes);
      if (!kind) return json({ error: "Use a PNG, JPG, GIF or WebP picture." }, 400);
      const v = Math.floor(now).toString(36) + Math.floor(Math.random() * 46656).toString(36).padStart(3, "0");
      const meta = { v, type: kind[1], mime: kind[0], bytes: bytes.length };
      await putSetting(env, "img:" + v, data);
      for (const n of names) await putSetting(env, n, JSON.stringify(meta));
      await gcMedia(env);
      return json({ ok: true, deny: meta });
    }
    if (request.method === "POST" && path === "/api/key") {
      let b, ids;
      try { b = await request.json(); ids = parseIds(b); } catch { return json({ error: "bad request" }, 400); }
      const k = String(b.key || "").trim();
      const names = ids ? ids.map((id) => "api_key:" + id) : ["api_key"];
      if (!k) for (const n of names) await delSetting(env, n);
      else {
        if (!KEY_RE.test(k)) return json({ error: "That does not look like a Claude API key (it starts with sk-ant-)." }, 400);
        for (const n of names) await putSetting(env, n, k);
      }
      return json({ ok: true, key: await keyInfo(env) });
    }
    if (request.method === "POST" && path === "/api/whitelist") {
      let b;
      try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
      await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('whitelist', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1")
        .bind(b && b.on === false ? "0" : "1").run();
      return json({ ok: true });
    }
    if (request.method === "POST" && (path === "/api/block" || path === "/api/forget" || path === "/api/nickname")) {
      let b;
      try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
      const id = String(b && b.id || "");
      if (!/^[0-9a-f]{12}$/.test(id)) return json({ error: "bad id" }, 400);
      if (path === "/api/forget") {
        await env.DB.prepare("DELETE FROM devices WHERE id = ?1").bind(id).run();
        await env.DB.prepare("DELETE FROM settings WHERE key IN (?1, ?2)").bind("api_key:" + id, "deny_meta:" + id).run();
        await gcMedia(env);
      }
      else if (path === "/api/nickname") await env.DB.prepare("UPDATE devices SET nickname = ?2 WHERE id = ?1").bind(id, clip(b.nickname, 40)).run();
      else await env.DB.prepare("UPDATE devices SET blocked = ?2, pending = 0, block_message = ?3 WHERE id = ?1")
        .bind(id, b.blocked ? 1 : 0, b.blocked ? clip(b.message, 200) : "").run();
      return json({ ok: true });
    }
  }
  return json({ error: "not found" }, 404);
}

// `handle` rides along on the default export so server/test.mjs can call it with a fake clock; the runtime ignores it.
export default { fetch: (request, env) => handle(request, env), handle };

const ADMIN_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cursor AI devices</title><style>
:root{--bg:#0d0d0f;--card:#191919;--line:#34302a;--text:#f5f2ea;--mut:#b8b3a8;--gold:#d4af37;--ok:#76dca1;--bad:#ff6b6b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.4 -apple-system,system-ui,sans-serif;padding:24px}
h1{margin:0 0 4px;font-size:24px}.sub{color:var(--mut);margin-bottom:16px}
.bar{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:16px}
.pill{background:var(--card);border:1px solid var(--line);border-radius:999px;padding:6px 14px}
button{background:var(--card);color:var(--gold);border:1px solid var(--line);border-radius:8px;padding:8px 14px;font:inherit;cursor:pointer}
button.bad{color:var(--bad)}input[type=checkbox]{width:18px;height:18px;max-width:none;padding:0;margin:0;accent-color:var(--gold);vertical-align:middle}input[type=file]{width:auto;max-width:none}select{background:var(--card);color:var(--text);border:1px solid var(--line);border-radius:8px;padding:9px;font:inherit}.own{display:inline-block;margin:3px 6px 0 0;padding:1px 8px;border:1px solid var(--gold);border-radius:999px;color:var(--gold);font-size:11px}input{background:var(--card);color:var(--text);border:1px solid var(--line);border-radius:8px;padding:10px;font:inherit;width:100%;max-width:360px}
.wrap{overflow-x:auto;border:1px solid var(--line);border-radius:12px}table{border-collapse:collapse;width:100%;min-width:760px;background:var(--card)}
th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}th{color:var(--mut);font-weight:500;font-size:12px;text-transform:uppercase;letter-spacing:.4px}
tr:last-child td{border-bottom:0}.dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px;background:#6b6a65}
.on{background:var(--ok)}.pend{background:var(--gold)}.off{background:var(--bad)}.mut{color:var(--mut)}#login{max-width:420px;margin:12vh auto}.err{color:var(--bad);min-height:20px}
</style></head><body>
<div id="login"><h1>Cursor AI devices</h1><p class="sub">Owner only. Enter your admin key.</p>
<input id="key" type="password" autocomplete="off" placeholder="Admin key"> <p><button id="go">Open dashboard</button></p><div class="err" id="err"></div></div>
<div id="app" hidden><h1>Cursor AI devices</h1><div class="sub">Everyone who has ever used the app. Updates every 10 seconds.</div>
<div class="bar"><span class="pill" id="s_online"></span><span class="pill" id="s_total"></span><span class="pill" id="s_wait" hidden></span><span class="pill" id="s_sel" hidden style="border-color:#d4af37"></span><button id="wl"></button><button id="kb"></button><button id="db"></button><button id="out">Lock</button></div>
<div id="dp" class="pill" hidden style="border-radius:12px;margin-bottom:16px"><div class="mut" style="margin-bottom:8px">Shown full screen instead of the red ACCESS DENIED text on blocked or not-yet-approved devices. PNG, JPG, GIF or WebP, up to 1.2 MB. A GIF plays. A device with no picture of its own uses the default; the default is the red text until you upload one.</div>
<div style="margin-bottom:8px">Apply to: <select id="dscope"></select></div>
<div id="dprev" style="margin-bottom:8px"></div><input id="dfile" type="file" accept="image/png,image/jpeg,image/gif,image/webp"> <button id="ddel" class="bad"></button> <span class="err" id="derr"></span></div>
<div id="kp" class="pill" hidden style="border-radius:12px;margin-bottom:16px"><div class="mut" style="margin-bottom:8px">Claude API key. Approved devices receive it automatically and the app has no place to enter one. A device with no key of its own uses the default. Keys are never shown again after saving.</div>
<div style="margin-bottom:8px">Apply to: <select id="kscope"></select></div>
<input id="kin" type="password" autocomplete="off" placeholder="sk-ant-..."> <button id="ksave">Save key</button> <button id="kdel" class="bad"></button> <span class="err" id="kerr"></span></div>
<div class="wrap"><table><thead><tr><th><input type="checkbox" id="selall" title="Select all"></th><th>Status</th><th>Name</th><th>Device</th><th>System</th><th>Version</th><th>Last seen</th><th>Captures</th><th>First seen</th><th></th></tr></thead><tbody id="rows"></tbody></table></div></div>
<script>
var KEY=sessionStorage.getItem("k")||"",WL=true,KS={},DS=null,SEL={},IDS=[];
function selIds(){return IDS.filter(function(i){return SEL[i]})}
function scopeUI(){var n=selIds().length;["kscope","dscope"].forEach(function(id){var el=$(id),cur=el.value||"all";el.textContent="";
var a=document.createElement("option");a.value="all";a.textContent="Default (everyone without their own)";el.appendChild(a);
var b=document.createElement("option");b.value="sel";b.textContent="Selected devices ("+n+")";b.disabled=!n;el.appendChild(b);el.value=(cur==="sel"&&n)?"sel":"all"});
$("kdel").textContent=$("kscope").value==="sel"?"Use default key":"Remove default key";$("ddel").textContent=$("dscope").value==="sel"?"Use default picture":"Back to red text";
$("s_sel").hidden=!n;$("s_sel").textContent=n+" selected";$("selall").checked=IDS.length>0&&n===IDS.length}
function scopeIds(id){return $(id).value==="sel"?selIds():undefined}
function $(i){return document.getElementById(i)}
function ago(ms,now){if(!ms)return "never";var s=Math.max(0,Math.round((now-ms)/1000));if(s<60)return s+"s ago";if(s<3600)return Math.round(s/60)+" min ago";if(s<86400)return Math.round(s/3600)+" h ago";return Math.round(s/86400)+" d ago"}
function td(tr,text,cls){var c=document.createElement("td");c.textContent=text;if(cls)c.className=cls;tr.appendChild(c);return c}
function api(path,body){return fetch(path,{method:body?"POST":"GET",headers:{"authorization":"Bearer "+KEY,"content-type":"application/json"},body:body?JSON.stringify(body):undefined}).then(function(r){if(r.status===401)throw new Error("Wrong admin key");if(!r.ok)return r.json().then(function(j){throw new Error(j.error||"Error "+r.status)},function(){throw new Error("Error "+r.status)});return r.json()})}
function show(d){$("login").hidden=true;$("app").hidden=false;$("s_online").textContent=d.online+" online now";$("s_total").textContent=d.total+" device"+(d.total===1?"":"s")+" ever";WL=d.whitelist;$("wl").textContent=WL?"New devices: need my approval":"New devices: allowed automatically";$("wl").title="Click to switch";
DS=d.deny||null;$("db").textContent=DS?"Denied picture: "+DS.type.toUpperCase():"Denied picture: red text";$("dprev").innerHTML=DS?'<img src="/deny?v='+encodeURIComponent(DS.v)+'" style="max-width:240px;max-height:160px;border-radius:8px;background:#000">':"";
KS=d.key||{};$("kb").textContent=KS.set?"API key: set (…"+KS.last4+")":"API key: not set";$("kb").style.color=KS.set?"":"#ff6b6b";
$("s_wait").hidden=!d.waiting;$("s_wait").textContent=d.waiting+" waiting for approval";$("s_wait").style.borderColor="#d4af37";
IDS=d.devices.map(function(x){return x.id});Object.keys(SEL).forEach(function(k){if(IDS.indexOf(k)<0)delete SEL[k]});
var body=$("rows");body.textContent="";
d.devices.forEach(function(x){var tr=document.createElement("tr");var cb=document.createElement("td");var ck=document.createElement("input");ck.type="checkbox";ck.checked=!!SEL[x.id];ck.onchange=function(){SEL[x.id]=ck.checked;scopeUI()};cb.appendChild(ck);tr.appendChild(cb);var c=document.createElement("td");var dot=document.createElement("span");dot.className="dot"+(x.pending?" pend":x.blocked?" off":(x.online?" on":""));c.appendChild(dot);
c.appendChild(document.createTextNode(x.pending?"Pending approval":x.blocked?"Blocked":(x.using?"Using now":(x.online?"Online":"Offline"))));tr.appendChild(c);
var nc=td(tr,x.nickname||x.display_name||"(no name)");if(x.nickname&&x.display_name&&x.display_name!==x.nickname){var sm=document.createElement("div");sm.className="mut";sm.style.fontSize="12px";sm.textContent="says: "+x.display_name;nc.appendChild(sm)}
if(x.own_key!==null||x.own_deny){var bd=document.createElement("div");if(x.own_key!==null){var k1=document.createElement("span");k1.className="own";k1.textContent="own key …"+x.own_key;bd.appendChild(k1)}
if(x.own_deny){var k2=document.createElement("span");k2.className="own";k2.textContent="own picture "+x.own_deny.type.toUpperCase();bd.appendChild(k2)}nc.appendChild(bd)}
td(tr,x.name+"  ·  "+x.id,"mut");td(tr,x.platform,"mut");td(tr,x.version,"mut");td(tr,ago(x.last_seen,d.now),x.online?"":"mut");td(tr,String(x.captures),"mut");td(tr,ago(x.first_seen,d.now),"mut");
var a=document.createElement("td");var b=document.createElement("button");b.textContent=x.pending?"Approve":x.blocked?"Allow":"Block";if(!x.blocked)b.className="bad";
b.onclick=function(){api("/api/block",{id:x.id,blocked:!x.blocked}).then(load).catch(fail)};a.appendChild(b);
var n=document.createElement("button");n.textContent="Nickname";n.style.marginLeft="8px";n.onclick=function(){var v=prompt("Nickname for "+(x.display_name||x.name)+" (leave empty to remove):",x.nickname||"");if(v!==null)api("/api/nickname",{id:x.id,nickname:v}).then(load).catch(fail)};a.appendChild(n);
var f=document.createElement("button");f.textContent="Forget";f.style.marginLeft="8px";f.onclick=function(){if(confirm("Delete "+(x.nickname||x.display_name||x.name)+" from the list?"))api("/api/forget",{id:x.id}).then(load).catch(fail)};a.appendChild(f);tr.appendChild(a);body.appendChild(tr)});scopeUI()}
function fail(e){sessionStorage.removeItem("k");KEY="";$("app").hidden=true;$("login").hidden=false;$("err").textContent=e.message}
function load(){if(!KEY)return;api("/api/devices").then(show).catch(fail)}
$("go").onclick=function(){KEY=$("key").value.trim();sessionStorage.setItem("k",KEY);$("err").textContent="";load()};
$("key").onkeydown=function(e){if(e.key==="Enter")$("go").click()};
$("wl").onclick=function(){if(WL&&!confirm("Allow every NEW device automatically from now on? (Devices already waiting stay blocked until you approve them.)"))return;api("/api/whitelist",{on:!WL}).then(load).catch(fail)};
$("selall").onchange=function(){var on=this.checked;IDS.forEach(function(i){SEL[i]=on});load()};
$("kscope").onchange=$("dscope").onchange=scopeUI;
function openPanel(p,scope){var el=$(p);el.hidden=!el.hidden;if(!el.hidden&&selIds().length)$(scope).value="sel";scopeUI()}
$("db").onclick=function(){$("derr").textContent="";openPanel("dp","dscope")};
function saveDeny(v){api("/api/deny",{data:v,ids:scopeIds("dscope")}).then(function(){$("dfile").value="";load()}).catch(function(e){$("derr").textContent=e.message})}
$("dfile").onchange=function(){var f=this.files[0];if(!f)return;if(f.size>1200000){$("derr").textContent="Too big. The limit is 1.2 MB.";this.value="";return}
var r=new FileReader();r.onload=function(){saveDeny(String(r.result).split(",")[1]||"")};r.onerror=function(){$("derr").textContent="Could not read that file."};r.readAsDataURL(f)};
$("ddel").onclick=function(){saveDeny("")};
$("kb").onclick=function(){$("kerr").textContent="";openPanel("kp","kscope")};
function saveKey(v){api("/api/key",{key:v,ids:scopeIds("kscope")}).then(function(){$("kin").value="";$("kp").hidden=true;load()}).catch(function(e){$("kerr").textContent=e.message})}
$("ksave").onclick=function(){var v=$("kin").value.trim();if(!v){$("kerr").textContent="Paste a key first.";return}saveKey(v)};
$("kdel").onclick=function(){if($("kscope").value==="sel"||confirm("Remove the default API key? Devices without a key of their own will stop working until you set a new one."))saveKey("")};
$("out").onclick=function(){fail(new Error("Locked"))};
setInterval(load,10000);load();
</script></body></html>`;
