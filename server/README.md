# Owner dashboard (who is using Cursor AI)

A tiny Cloudflare Worker + D1 database (both free). It shows everyone who ever used the app, who is online right now, who is taking captures, and lets you Block / Allow / Forget a device. Only you can open it: the page asks for an admin key that only you know. Each app reports once a minute: person's name (if they typed one), device name, Device ID, system, app version, capture count, last active time. **Never** screenshots, answers, prompts, API keys or IP addresses. The Device Access card in the app tells people this.

## Set it up (about 10 minutes, once)
1. Sign in at dash.cloudflare.com (free account) -> **Workers & Pages** -> **Create** -> **Create Worker**. Name it `cursor-ai-devices` -> **Deploy**.
2. Click **Edit code**. Delete everything, paste the whole of `server/worker.js` from this repo, click **Deploy**.
3. Create the database: left menu **Storage & Databases** -> **D1 SQL Database** -> **Create database**, name `cursor-ai`. (The Worker creates its table by itself.)
4. Back in your Worker -> **Settings** -> **Bindings** -> **Add** -> **D1 database**. Variable name: `DB` (exactly). Pick `cursor-ai`. Save.
5. Worker -> **Settings** -> **Variables and secrets** -> **Add** -> type **Secret**, name `ADMIN_KEY`, value: a long random password (24+ characters; the Worker refuses anything under 12). Deploy. Save this key somewhere safe: it is the only way into the dashboard.
6. Open `https://cursor-ai-devices.<your-subdomain>.workers.dev/admin`, enter the admin key. Bookmark it.
7. Tell the apps where to report: edit `access.json` in this repo and add your Worker URL (https only, no trailing slash):
   ```
   { "server": "https://cursor-ai-devices.<your-subdomain>.workers.dev", "enabled": true, "mode": "blocklist", "message": "...", "devices": {} }
   ```
   Within 15 minutes (or at next launch) every app on v1.0.5+ starts reporting.

## Using it
- **Whitelist (default):** a device that reports for the first time shows as *Pending approval* and is blocked until you click **Approve**. The pill at the top counts how many are waiting. The button next to it switches between "New devices: need my approval" and "New devices: allowed automatically". Devices you already allowed keep working, even offline.
- **Status**: *Using now* = took a capture in the last 5 minutes; *Online* = heard from in the last 2.5 minutes; *Offline* otherwise; *Blocked* = you switched it off.
- **Nickname** sets your own label for a device (shown as the main name; their own name stays underneath as "says: ..."). Empty removes it.
- **Block** switches a device off within a minute (its next heartbeat). **Allow** switches it back on. **Forget** removes the row (it reappears if that device runs the app again).
- Free limits: D1 allows 100,000 writes/day, about 65 always-on devices at one heartbeat a minute.

## Notes
- Anyone can send pings to `/ping` (that is how apps report), so the list can be spammed with fake devices; **Forget** removes them. Blocking and reading always need your admin key.
- It is a soft control: the app is open source and runs on the user's computer, so a determined person can edit it or stay offline. Older app versions (before 1.0.5) do not report.
- Test the Worker logic yourself: `node server/test.mjs` (Node 22+).

## Updating the Worker later
When `server/worker.js` changes in this repo: Cloudflare -> your Worker -> **Edit code** -> select all, paste the new file, **Deploy**. Your data, the `DB` binding and the `ADMIN_KEY` secret stay as they are.


## The API key

Open the dashboard and press **API key** (top bar). Paste your Claude key and **Save key**. Every approved device then gets it
automatically, and the app has no place to enter one. **Remove key** stops all devices until you set a new one.

- The key is stored in your D1 database and is only sent to approved, unblocked devices. The dashboard never shows it again (only the last 4 characters).
- Anyone with the app can in principle extract the key from their own computer, so treat it as shared. In the Anthropic Console put a **spend limit** on this key, and rotate it (set a new one here) if you ever need to cut someone off.

## Per-device keys and pictures

Tick devices in the table (the box in the header selects all). In the **API key** or **Denied picture** panel choose
*Selected devices* to give just those devices their own key or picture, or *Default* to set it for everyone without their own.
**Use default key / Use default picture** takes the selected devices back to the default; **Back to red text** removes the
default picture (the app then shows the red ACCESS DENIED text). Forgetting a device also removes its own key and picture.
