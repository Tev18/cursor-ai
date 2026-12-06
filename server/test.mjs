// node server/test.mjs   (Node 22+; uses the built-in SQLite, which is what D1 is)
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import worker from "./worker.js";
const handle = worker.handle;

function d1() {
  const db = new DatabaseSync(":memory:");
  return { prepare(sql) {
    let args = [];
    const st = { bind(...a) { args = a; return st; },
      async run() { db.prepare(sql).run(...args); return {}; },
      async first() { return db.prepare(sql).get(...args) ?? null; },
      async all() { return { results: db.prepare(sql).all(...args) }; } };
    return st; } };
}
const env = { DB: d1(), ADMIN_KEY: "owner-secret-key-123" };
const T0 = 1_800_000_000_000;
const post = (p, body, key) => new Request("https://x" + p, { method: "POST", headers: key ? { authorization: "Bearer " + key } : {}, body: JSON.stringify(body) });
const get = (p, key) => new Request("https://x" + p, { headers: key ? { authorization: "Bearer " + key } : {} });
const ping = (o, now) => handle(post("/ping", { id: "a1b2c3d4e5f6", name: "Ali-MacBook", display_name: "Ali", platform: "mac", version: "1.0.4", captures: 0, last_capture: 0, ...o }), env, now);

// whitelist mode is ON by default: a brand-new device is blocked until approved
{
  let r0 = await ping({ id: "999999999999", name: "Stranger" }, T0);
  assert.deepEqual(await r0.json(), { allowed: false, pending: true, message: "Waiting for the owner to approve this device. Send them your name and Device ID." });
  let l0 = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 1)).json();
  assert.equal(l0.whitelist, true); assert.equal(l0.waiting, 1); assert.equal(l0.devices[0].pending, true); assert.equal(l0.devices[0].blocked, true);
  await ping({ id: "999999999999", name: "Stranger" }, T0 + 2);     // keeps reporting: still waiting, not duplicated
  assert.equal((await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 3)).json()).total, 1);
  await handle(post("/api/block", { id: "999999999999", blocked: false }, "owner-secret-key-123"), env, T0 + 4);   // Approve
  assert.equal((await (await ping({ id: "999999999999" }, T0 + 5)).json()).allowed, true);
  l0 = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 6)).json(); assert.equal(l0.waiting, 0); assert.equal(l0.devices[0].pending, false);
  // approved device stays approved when it reports again; later block still works and is not "pending"
  await handle(post("/api/block", { id: "999999999999", blocked: true, message: "bye" }, "owner-secret-key-123"), env, T0 + 7);
  assert.deepEqual(await (await ping({ id: "999999999999" }, T0 + 8)).json(), { allowed: false, message: "bye" });
  // owner turns the whitelist off: new devices are allowed on first contact; devices already waiting are NOT auto-approved
  await handle(post("/api/block", { id: "999999999999", blocked: false }, "owner-secret-key-123"), env, T0 + 9);
  await ping({ id: "888888888888" }, T0 + 10);   // waits (whitelist on)
  r0 = await handle(post("/api/whitelist", { on: false }), env, T0); assert.equal(r0.status, 401);   // needs the key
  await handle(post("/api/whitelist", { on: false }, "owner-secret-key-123"), env, T0 + 11);
  assert.equal((await (await ping({ id: "777777777777" }, T0 + 12)).json()).allowed, true);
  assert.equal((await (await ping({ id: "888888888888" }, T0 + 13)).json()).allowed, false);
  l0 = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 14)).json(); assert.equal(l0.whitelist, false);
  await handle(post("/api/whitelist", { on: true }, "owner-secret-key-123"), env, T0 + 15);
  assert.equal((await (await ping({ id: "666666666666" }, T0 + 16)).json()).allowed, false);
  for (const id of ["999999999999", "888888888888", "777777777777", "666666666666"]) await handle(post("/api/forget", { id }, "owner-secret-key-123"), env, T0 + 20);
  await handle(post("/api/whitelist", { on: false }, "owner-secret-key-123"), env, T0 + 21);   // the older tests below assume auto-allow
}
// GitHub build machines are ignored (never stored), and old rows from them are cleaned out of the list
{
  for (const [id, name] of [["a00000000001", "runnervm8axu0"], ["a00000000002", "ip-10-0-138-85"], ["a00000000003", "RUNNER-abc"]]) {
    const rr = await ping({ id, name }, T0); assert.deepEqual(await rr.json(), { allowed: true, message: "" });
  }
  assert.equal((await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 1)).json()).devices.filter((d) => d.id.startsWith("a0000000")).length, 0);
  await env.DB.prepare("INSERT INTO devices (id, name, first_seen, last_seen) VALUES ('b00000000001', 'runnervm1xyz', 1, 2)").run();   // a row left by an old version
  await env.DB.prepare("INSERT INTO devices (id, name, first_seen, last_seen) VALUES ('b00000000002', 'ip-10-0-130-247', 1, 2)").run();
  await env.DB.prepare("INSERT INTO devices (id, name, first_seen, last_seen) VALUES ('b00000000003', 'Yousefs-MacBook-Air.local', 1, 2)").run();
  const l = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 2)).json();
  assert.deepEqual(l.devices.filter((d) => d.id.startsWith("b0000000")).map((d) => d.name), ["Yousefs-MacBook-Air.local"]);
  await handle(post("/api/forget", { id: "b00000000003" }, "owner-secret-key-123"), env, T0 + 3);
}
let r = await ping({}, T0); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { allowed: true, message: "", key: "" });
r = await handle(get("/api/devices"), env, T0); assert.equal(r.status, 401);                       // no key
r = await handle(get("/api/devices", "wrong"), env, T0); assert.equal(r.status, 401);
r = await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 1000); let j = await r.json();
assert.equal(j.total, 1); assert.equal(j.online, 1); assert.equal(j.devices[0].display_name, "Ali"); assert.equal(j.devices[0].using, false);
// takes a capture: shows "using"
await ping({ captures: 3, last_capture: (T0 + 5000) / 1000 }, T0 + 6000);
j = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 7000)).json(); assert.equal(j.devices[0].using, true); assert.equal(j.devices[0].captures, 3);
// time passes: offline
j = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 10 * 60_000)).json(); assert.equal(j.devices[0].online, false); assert.equal(j.devices[0].using, false);
// counters never go backwards; first_seen kept
await ping({ captures: 1 }, T0 + 20_000); j = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 21_000)).json();
assert.equal(j.devices[0].captures, 3); assert.equal(j.devices[0].first_seen, T0);
// block -> next ping says not allowed
r = await handle(post("/api/block", { id: "a1b2c3d4e5f6", blocked: true, message: "Switched off" }, "owner-secret-key-123"), env, T0); assert.equal((await r.json()).ok, true);
assert.deepEqual(await (await ping({}, T0 + 30_000)).json(), { allowed: false, message: "Switched off" });
await handle(post("/api/block", { id: "a1b2c3d4e5f6", blocked: false }, "owner-secret-key-123"), env, T0); assert.equal((await (await ping({}, T0 + 40_000)).json()).allowed, true);
// nickname: owner-set, survives later pings, needs the key, markup stripped, empty removes it
r = await handle(post("/api/nickname", { id: "a1b2c3d4e5f6", nickname: "Ali (cousin)" }), env, T0); assert.equal(r.status, 401);
r = await handle(post("/api/nickname", { id: "a1b2c3d4e5f6", nickname: "Ali <b>(cousin)</b>" }, "owner-secret-key-123"), env, T0); assert.equal((await r.json()).ok, true);
await ping({ display_name: "Different" }, T0 + 50_000);
j = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 51_000)).json(); assert.equal(j.devices[0].nickname, "Ali b(cousin)/b"); assert.equal(j.devices[0].display_name, "Different");
await handle(post("/api/nickname", { id: "a1b2c3d4e5f6", nickname: "" }, "owner-secret-key-123"), env, T0);
j = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 52_000)).json(); assert.equal(j.devices[0].nickname, "");
// bad input
assert.equal((await ping({ id: "nothex" }, T0)).status, 400);
assert.equal((await handle(new Request("https://x/ping", { method: "POST", body: "{" }), env, T0)).status, 400);
r = await handle(post("/api/block", { id: "a1b2c3d4e5f6", blocked: true }), env, T0); assert.equal(r.status, 401);       // block needs the key
// markup in names is stripped
await ping({ id: "0123456789ab", name: "<img src=x onerror=alert(1)>", display_name: "<b>x</b>" }, T0);
j = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 1)).json(); assert.ok(!JSON.stringify(j).includes("<"));
// forget
await handle(post("/api/forget", { id: "0123456789ab" }, "owner-secret-key-123"), env, T0);
j = await (await handle(get("/api/devices", "owner-secret-key-123"), env, T0 + 1)).json(); assert.equal(j.total, 1);
// API key: set in the dashboard, shown only as last 4, sent only to approved (unblocked) devices
{
  const K = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWX1234", A = "owner-secret-key-123";
  let rr = await (await ping({ id: "c00000000001", name: "Key-Mac" }, T0)).json(); assert.equal(rr.key, "");        // nothing set yet
  assert.equal((await handle(post("/api/key", { key: K }), env, T0)).status, 401);                                  // admin only
  assert.equal((await handle(post("/api/key", { key: "not a key" }, A), env, T0)).status, 400);
  assert.equal((await handle(post("/api/key", { key: "sk-ant-short" }, A), env, T0)).status, 400);
  assert.equal((await handle(post("/api/key", { key: K }, A), env, T0)).status, 200);
  const jj = await (await handle(get("/api/devices", A), env, T0)).json();
  assert.deepEqual(jj.key, { set: true, last4: "1234" }); assert.ok(!JSON.stringify(jj).includes(K));            // never sent back to the page
  rr = await (await ping({ id: "c00000000001", name: "Key-Mac" }, T0)).json(); assert.equal(rr.key, K);            // approved device gets it
  await handle(post("/api/block", { id: "c00000000001", blocked: true }, A), env, T0);
  rr = await (await ping({ id: "c00000000001", name: "Key-Mac" }, T0)).json(); assert.equal(rr.allowed, false); assert.ok(!("key" in rr));   // blocked: no key
  rr = await (await ping({ id: "a1b2c3d4e5f6", name: "runnervm9" }, T0)).json(); assert.ok(!("key" in rr));        // build machines: no key
  await handle(post("/api/block", { id: "c00000000001", blocked: false }, A), env, T0);
  await handle(post("/api/key", { key: "" }, A), env, T0);                                                          // remove
  assert.deepEqual((await (await handle(get("/api/devices", A), env, T0)).json()).key, { set: false, last4: "" });
  rr = await (await ping({ id: "c00000000001", name: "Key-Mac" }, T0)).json(); assert.equal(rr.key, "");
  await handle(post("/api/forget", { id: "c00000000001" }, A), env, T0);
}
// Denied picture: admin uploads a PNG/GIF, blocked devices are told its version, anyone can fetch it, allowed devices are not told
{
  const A = "owner-secret-key-123";
  const b64 = (bytes) => Buffer.from(bytes).toString("base64");
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3], GIF = [...Buffer.from("GIF89a"), 1, 2, 3];
  assert.equal((await handle(new Request("https://x/deny"), env, T0)).status, 404);                                  // nothing yet
  assert.equal((await handle(post("/api/deny", { data: b64(PNG) }), env, T0)).status, 401);                          // admin only
  assert.equal((await handle(post("/api/deny", { data: b64(Buffer.from("<html>")) }, A), env, T0)).status, 400);    // not a picture
  assert.equal((await handle(post("/api/deny", { data: b64(Buffer.alloc(1_300_000, 0x41)) }, A), env, T0)).status, 400);   // too big
  await ping({ id: "d00000000001", name: "Deny-Mac" }, T0);
  await handle(post("/api/block", { id: "d00000000001", blocked: true }, A), env, T0);
  let rr = await (await ping({ id: "d00000000001", name: "Deny-Mac" }, T0)).json(); assert.equal(rr.allowed, false); assert.ok(!("deny" in rr));   // none set
  let up = await handle(post("/api/deny", { data: b64(GIF) }, A), env, T0 + 5); assert.equal(up.status, 200);
  assert.equal((await up.json()).deny.type, "gif");
  rr = await (await ping({ id: "d00000000001", name: "Deny-Mac" }, T0)).json();
  assert.equal(rr.deny.type, "gif"); assert.match(rr.deny.v, /^[0-9a-z]+$/);                                           // pending device is told
  const pic = await handle(new Request("https://x/deny?v=" + rr.deny.v), env, T0);
  assert.equal(pic.status, 200); assert.equal(pic.headers.get("content-type"), "image/gif");
  assert.deepEqual([...new Uint8Array(await pic.arrayBuffer())], GIF);
  await handle(post("/api/block", { id: "d00000000001", blocked: false }, A), env, T0);
  rr = await (await ping({ id: "d00000000001", name: "Deny-Mac" }, T0)).json(); assert.equal(rr.allowed, true); assert.ok(!("deny" in rr));   // allowed: nothing
  assert.equal((await (await handle(get("/api/devices", A), env, T0)).json()).deny.type, "gif");
  await handle(post("/api/deny", { data: b64(PNG) }, A), env, T0 + 9);                                                 // replace
  assert.equal((await (await handle(get("/api/devices", A), env, T0)).json()).deny.type, "png");
  await handle(post("/api/deny", { data: "" }, A), env, T0);                                                           // back to red text
  assert.equal((await handle(new Request("https://x/deny"), env, T0)).status, 404);
  assert.equal((await (await handle(get("/api/devices", A), env, T0)).json()).deny, null);
  await handle(post("/api/forget", { id: "d00000000001" }, A), env, T0);
}
// Per-device keys and pictures, "selected devices", and falling back to the default
{
  const A = "owner-secret-key-123", K0 = "sk-ant-api03-DEFAULTKEYDEFAULTKEY0000", K1 = "sk-ant-api03-ONLYFORDEVICEONE111111", K2 = "sk-ant-api03-ONLYFORDEVICETWO222222";
  const b64 = (bytes) => Buffer.from(bytes).toString("base64");
  const PNG = [0x89, 0x50, 0x4e, 0x47, 1, 2, 3], GIF = [...Buffer.from("GIF89a"), 9, 9, 9];
  const D1 = "e00000000001", D2 = "e00000000002", D3 = "e00000000003";
  const api = async (path, body) => handle(post(path, body, A), env, T0 + 50);
  const list = async () => (await (await handle(get("/api/devices", A), env, T0 + 50)).json());
  const pg = async (id, blocked) => { await ping({ id, name: "Dev-" + id.slice(-1) }, T0 + 50); await api("/api/block", { id, blocked }); return (await (await ping({ id, name: "Dev-" + id.slice(-1) }, T0 + 50)).json()); };
  for (const id of [D1, D2, D3]) await pg(id, false);

  // keys: default, then one device's own, then several devices at once, then fall back
  assert.equal((await api("/api/key", { key: K0 })).status, 200);
  assert.equal((await api("/api/key", { key: K1, ids: [D1] })).status, 200);
  const key = async (id) => (await (await ping({ id, name: "x" }, T0 + 50)).json()).key;
  assert.equal(await key(D1), K1); assert.equal(await key(D2), K0); assert.equal(await key(D3), K0);
  let l = await list(); const dev = (id) => l.devices.find((d) => d.id === id);
  assert.equal(dev(D1).own_key, "1111"); assert.equal(dev(D2).own_key, null); assert.ok(!JSON.stringify(l).includes(K1)); assert.deepEqual(l.key, { set: true, last4: K0.slice(-4) });
  assert.equal((await api("/api/key", { key: K2, ids: [D2, D3] })).status, 200);                                 // "select all"
  assert.equal(await key(D2), K2); assert.equal(await key(D3), K2); assert.equal(await key(D1), K1);
  assert.equal((await api("/api/key", { key: "", ids: [D1, D2, D3] })).status, 200);                             // all back to the default
  assert.equal(await key(D1), K0); assert.equal(await key(D3), K0); l = await list(); assert.equal(dev(D1).own_key, null);
  assert.equal((await api("/api/key", { key: K1, ids: ["nope"] })).status, 400);                                 // bad ids
  assert.equal((await api("/api/key", { key: K1, ids: [] })).status, 400);                                       // empty selection is not "everyone"
  await api("/api/key", { key: "" });                                                                            // no default key now
  assert.equal(await key(D1), "");

  // pictures: red text by default; a default picture; own picture for one device; one upload shared by several; fall back
  await pg(D1, true); await pg(D2, true); await pg(D3, true);
  const deny = async (id) => (await (await ping({ id, name: "x" }, T0 + 50)).json()).deny;
  assert.equal(await deny(D1), undefined);                                                                       // default = red text
  assert.equal((await api("/api/deny", { data: b64(PNG) })).status, 200);                                        // default picture
  assert.equal((await deny(D1)).type, "png");
  assert.equal((await api("/api/deny", { data: b64(GIF), ids: [D2, D3] })).status, 200);                         // own picture for two
  assert.equal((await deny(D1)).type, "png"); assert.equal((await deny(D2)).type, "gif"); assert.equal((await deny(D3)).v, (await deny(D2)).v);
  const gv = (await deny(D2)).v, imgs = async () => (await env.DB.prepare("SELECT key FROM settings WHERE key LIKE 'img:%'").all()).results.length;
  assert.equal(await imgs(), 2);                                                                                 // shared, not copied
  assert.equal((await handle(new Request("https://x/deny?v=" + gv), env, T0)).headers.get("content-type"), "image/gif");
  l = await list(); assert.equal(dev(D2).own_deny.type, "gif"); assert.equal(dev(D1).own_deny, null); assert.equal(l.deny.type, "png");
  assert.equal((await api("/api/deny", { data: "", ids: [D2, D3] })).status, 200);                               // fall back to the default
  assert.equal((await deny(D2)).type, "png"); assert.equal(await imgs(), 1);                                     // unused file cleaned up
  assert.equal((await handle(new Request("https://x/deny?v=" + gv), env, T0)).status, 404);
  assert.equal((await api("/api/deny", { data: b64(GIF), ids: [D1] })).status, 200);
  await api("/api/forget", { id: D1 });                                                                          // forgetting removes own settings
  assert.equal(await imgs(), 1);
  assert.equal((await api("/api/deny", { data: "" })).status, 200);                                              // back to the red text for everyone
  assert.equal(await deny(D2), undefined); assert.equal(await imgs(), 0);
  assert.equal((await api("/api/deny", { data: b64(GIF), ids: ["zz"] })).status, 400);
  for (const id of [D2, D3]) await api("/api/forget", { id });
}
// weak/missing admin key is refused even if it "matches"
assert.equal((await handle(get("/api/devices", "short"), { ...env, ADMIN_KEY: "short" }, T0)).status, 401);
assert.equal((await handle(get("/api/devices", ""), { ...env, ADMIN_KEY: undefined }, T0)).status, 401);
// dashboard page holds no data and is locked down
r = await handle(get("/admin"), env, T0); const html = await r.text(); assert.equal(r.status, 200); assert.ok(html.includes("Admin key")); assert.ok(!html.includes("Ali"));
assert.ok(r.headers.get("content-security-policy").includes("default-src 'none'"));
// migration: a table created by an older worker (no nickname column) is upgraded in place, rows kept
{
  const { default: fresh } = await import("./worker.js?migrate");
  const old = new DatabaseSync(":memory:");
  old.exec("CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT, display_name TEXT, platform TEXT, version TEXT, first_seen INTEGER, last_seen INTEGER, captures INTEGER DEFAULT 0, last_capture INTEGER DEFAULT 0, blocked INTEGER DEFAULT 0, block_message TEXT DEFAULT '')");
  old.exec("INSERT INTO devices (id, name, first_seen, last_seen) VALUES ('ffffffffffff', 'Old PC', 1, 2)");
  const wrap = { prepare(sql) { let a = []; const st = { bind(...x) { a = x; return st; }, async run() { old.prepare(sql).run(...a); return {}; }, async first() { return old.prepare(sql).get(...a) ?? null; }, async all() { return { results: old.prepare(sql).all(...a) }; } }; return st; } };
  const e2 = { DB: wrap, ADMIN_KEY: "owner-secret-key-123" };
  const j2 = await (await fresh.handle(get("/api/devices", "owner-secret-key-123"), e2, T0)).json();
  assert.equal(j2.devices[0].name, "Old PC"); assert.equal(j2.devices[0].nickname, ""); assert.equal(j2.devices[0].blocked, false);   // existing rows are untouched by the upgrade
  await fresh.handle(post("/api/nickname", { id: "ffffffffffff", nickname: "Dad" }, "owner-secret-key-123"), e2, T0);
  assert.equal((await (await fresh.handle(get("/api/devices", "owner-secret-key-123"), e2, T0)).json()).devices[0].nickname, "Dad");
}
console.log("worker tests OK");
