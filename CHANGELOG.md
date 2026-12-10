# Changelog

All notable changes to Cursor AI. Format follows [Keep a Changelog](https://keepachangelog.com/); versions follow
[Semantic Versioning](https://semver.org/). Each `## [x.y.z]` section becomes the release notes on GitHub.

## [1.3.3] - 2026-12-10
### Removed
- The Mac "ignore the reopen message while a capture runs and for 5 seconds after the answer" change from 1.3.1 is taken out again. The popup keeps handing focus back to your app (1.3.2).

## [1.3.2] - 2026-12-10
### Fixed
- **The answer popup no longer takes the keyboard.** When you take a screenshot the app now remembers which app or window you were using and hands focus straight back to it (after the selection, after "Thinking…" and after the answer). On Windows the popup is also created as a non-activating window. You can keep typing where you were while the answer appears.

## [1.3.1] - 2026-12-10
### Fixed
- **Mac: the settings window no longer jumps to the front when an answer appears.** Taking a screenshot (region or full screen) now only shows the answer popup. macOS used to send a "reopen" when the popup appeared, which brought the Cursor AI window up and switched you away from what you were doing. It is ignored while a capture is running and for a few seconds after the answer shows; a Dock click later still opens settings.

## [Unreleased]
### Added (dashboard only: re-paste `server/worker.js`, no app update needed)
- **Per-device API keys and denied pictures.** Every row has a checkbox, with **select all** in the header. In the **API key** and **Denied picture** panels pick *Default (everyone without their own)* or *Selected devices*. A device with its own key or picture uses it; otherwise it uses the default, and the default picture is the red ACCESS DENIED text until you upload one. **Use default key / Use default picture** (for selected devices) and **Back to red text** (for the default) always take you back. Rows show small "own key" / "own picture" tags. One upload shared by many devices is stored once.

## [1.3.0] - 2026-12-06
### Added
- **Your own picture or GIF on the denied screen.** In the dashboard press **Denied picture**, choose a PNG, JPG, GIF or WebP (up to 1.2 MB) and every blocked or not-yet-approved device shows it full screen instead of the red ACCESS DENIED text. A GIF plays. **Back to red text** removes it. Devices pick it up within about a minute. Works on Mac, Windows and iPad. Re-paste `server/worker.js` into Cloudflare to get it.
- **iPad / iPhone app joins the dashboard** (also in this release). See below.

### Changed
- **iPad / iPhone app joins the dashboard.** It reports in like the computer apps, waits for your approval (whitelist), receives the API key you set in the dashboard, and has no API key field any more. Blocked or not-yet-approved devices get a full-screen red **ACCESS DENIED** and cannot capture. A new "Device access" section shows the Device ID and lets the person type their name. iOS has no hardware ID an app may read, so the Device ID belongs to the install: deleting and reinstalling the app makes it a new device that you approve again.

## [1.2.0] - 2026-12-03
### Added
- **One API key, set by the owner.** The dashboard has a new **API key** button: paste your Claude key once and every approved device receives it automatically (stored in each computer's Keychain / private file). Change or remove it in the dashboard and every device follows within about a minute. Blocked and not-yet-approved devices never get it.
### Changed
- When a dashboard is configured (all official builds) the app no longer shows an API key area at all: no field, Save, Test or Remove buttons. It shows "Provided by the owner" instead. Builds without a dashboard keep the old key area. A key someone typed in an older version stays until the dashboard sends one.
- Re-paste `server/worker.js` into Cloudflare to get this (the key is stored in the same D1 database).

## [1.1.0] - 2026-12-02
### Added
- **Saved Presets.** A new card in the settings window. Type a name, then **Save current prompt** to keep the prompt, or **Save current settings** to keep the model, prompt, popup opacity and size, Always on Top, Full Screen Mode and text colour together. Pick a saved prompt and press **Use prompt**, or pick saved settings and press **Load settings**; **Delete** removes one. Up to 50 of each. Presets live in `presets.json` next to your settings. Your API key and keyboard shortcuts are never part of a preset.

## [1.0.10] - 2026-11-18
### Changed
- **Much faster answers.** Screenshots are now sent as high-quality JPEG instead of PNG. A full-screen capture used to be a multi-megabyte PNG that took seconds to compress and upload; it is now a few hundred KB. Text stays sharp (same 2576 px limit, JPEG quality 90).

## [1.0.9] - 2026-11-18
### Added
- **Full Screen Mode.** A new switch under Always on Top. When it is on, the capture hotkey (or Capture now) takes the whole screen at once and sends it to Claude, with no clicking of two corners.

## [1.0.8] - 2026-11-18
### Added
- **Access denied screen.** When a blocked (or not yet approved) device tries to capture, the whole screen dims and **ACCESS DENIED** appears in big red bold text in the middle, with the owner's message under it. It closes by itself after a few seconds, or on click or any key.

## [1.0.7] - 2026-11-17
### Changed
- **Whitelist.** The dashboard is now an approval list: a device that has never been approved is blocked automatically ("Waiting for approval") until the owner clicks **Approve** in the dashboard. Approved devices keep working offline. The dashboard has a switch to allow new devices automatically instead. Re-paste `server/worker.js` into Cloudflare to get it (existing rows are kept and stay allowed).
- The apps report to the dashboard built into this version (`ACCESS_SERVER` in version.py), so even a device that never read `access.json` is covered. Builds without a dashboard set (empty `ACCESS_SERVER`) have no access control.

## [1.0.6] - 2026-11-17
### Added
- Windows: the gold app icon now shows in the title bar, taskbar and Alt+Tab (before, only the .exe file itself had it). The icon is bundled inside the exe.
- Owner dashboard: **Nickname** button to label a device with your own name for it (kept even if the person changes their own name). The Worker upgrades its table automatically; re-paste `server/worker.js` into Cloudflare to get it.

## [1.0.5] - 2026-11-17
### Added
- Owner dashboard (`server/`): a free Cloudflare Worker + D1 that lists everyone who ever used the app, who is online or using it now, and lets the owner Block/Allow/Forget a device. Protected by an admin key. Setup: `server/README.md`.
- Device Access card: optional "Your name" field and a plain statement of what the app reports (name, device, ID, system, version, capture count, last active; never screenshots, answers, prompts or your API key).
- Mac: the macOS Permissions card now explains how to fix Screen Recording if Cursor AI is already listed (remove it with the minus button, then add it again with the plus button from Applications).

## [1.0.4] - 2026-11-17
### Added
- **Device Access** card: shows this device's name and a short Device ID (with a Copy button) and whether access is on. The person who shares the app can switch a device off (or everyone, or use an allowlist) by editing `access.json` in the repo; the app checks it at start, every 30 minutes, and before a capture. Blocked devices see a message instead of an answer. This is a soft control (see docs/ACCESS.md). Owner tool: `tools/access.py`.

## [1.0.3] - 2026-11-17
### Fixed
- Screenshot quality: selected regions are no longer shrunk to 1568 px. The limit is now 2576 px on the long edge, so Retina/high-DPI text stays sharp (only very large regions are scaled, and always kept under the API's 5 MB limit).

## [1.0.2] - 2026-11-17
### Added
- **Popup Size** slider (50%–150%) in Appearance: scales the answer popup and its text together. Saved with your settings.

## [1.0.1] - 2026-11-17
### Fixed
- Mouse wheel and trackpad scrolling in the settings window (it threw an error instead of scrolling); also handles Tk 9 trackpad events.
- Update check failing with `CERTIFICATE_VERIFY_FAILED` on macOS Python (now trusts the certifi CA bundle).
- App icon (gold rounded square with a pointer) for the macOS app and the Windows exe.

## [1.0.0] - 2026-11-17
First tagged release of the desktop apps.

### Added
- **Black-and-gold interface** for the macOS and Windows apps: rounded cards, buttons, fields, dropdown, slider and
  switch with hover animations; compact layout that fits on one screen.
- **Updates** card: installed/latest version, *Check for Updates*, *Install Update*, status indicator, download progress,
  release notes and an automatic-check switch. Updates come from GitHub Releases, are verified (SHA-256 and an
  Ed25519 publisher signature when the build has a key; code-signature check on macOS), need your confirmation, keep your
  settings and API key, and relaunch the app. Optional GitHub token for private repositories.
- **API key field is always visible**: the saved key loads from the Keychain / Credential Manager, masked, with a
  Show/Hide toggle. It re-masks whenever the window is reopened.
- Popup opacity slider 10%–100% in 1% steps (85% on new installs) and an **Always on Top** switch.
- Keyboard shortcut buttons that record the next key combination (shown with ⌃ ⌥ ⇧ ⌘ on macOS), conflict detection.
- macOS Screen Recording status and shortcut button; Input Monitoring is no longer shown (shortcuts use Carbon hotkeys).
- Windows app with the same features (global hotkeys via `RegisterHotKey`).
- GitHub Actions: tests on every push; tagged pushes build, sign, (optionally) notarise and publish releases.

### Changed
- Settings moved to a single `SettingsStore` for secrets (API key, optional GitHub token) with Keychain/Credential Manager first.

### Earlier (before versioning)
- Chrome extension; two-click region selection; transparent, pinned answer popup; global hotkeys; text-colour hotkey;
  larger token budget with automatic retry.
