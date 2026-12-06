import Foundation
import CryptoKit
import UserNotifications

/// Settings and answer state shared by the app and the broadcast extension (App Group), plus helpers.
enum Shared {
    static let group = "group.com.yousef.cursorai"
    static let captureName = "com.yousef.cursorai.capture"   // app/Shortcut -> extension: "grab the screen and ask"
    static let answerName = "com.yousef.cursorai.answer"     // extension -> app: "new answer / status"
    static let defaultInstruction = "Reply with only the final answer — no explanation, no reasoning, no extra words. Answer this image:"
    static let models = ["claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5", "claude-fable-5-1"]

    static var defaults: UserDefaults { UserDefaults(suiteName: group) ?? .standard }

    static var apiKey: String {
        get { defaults.string(forKey: "apiKey") ?? "" }
        set { defaults.set(newValue.trimmingCharacters(in: .whitespacesAndNewlines), forKey: "apiKey") }
    }
    static var model: String {
        get { defaults.string(forKey: "model") ?? models[0] }
        set { defaults.set(newValue, forKey: "model") }
    }
    static var instruction: String {
        get { defaults.string(forKey: "instruction") ?? defaultInstruction }
        set { defaults.set(newValue, forKey: "instruction") }
    }
    /// Answer text size 0.5 ... 1.5 (the "Popup Size" setting).
    static var popupScale: Double {
        get { let v = defaults.double(forKey: "popupScale"); return v == 0 ? 1.0 : min(1.5, max(0.5, v)) }
        set { defaults.set(newValue, forKey: "popupScale") }
    }
    static var lastAnswer: String {
        get { defaults.string(forKey: "lastAnswer") ?? "" }
        set { defaults.set(newValue, forKey: "lastAnswer") }
    }
    static var lastError: String {
        get { defaults.string(forKey: "lastError") ?? "" }
        set { defaults.set(newValue, forKey: "lastError") }
    }
    static var lastAnswerAt: Double {
        get { defaults.double(forKey: "lastAnswerAt") }
        set { defaults.set(newValue, forKey: "lastAnswerAt") }
    }
    /// "idle" | "thinking"
    static var state: String {
        get { defaults.string(forKey: "state") ?? "idle" }
        set { defaults.set(newValue, forKey: "state") }
    }
    static var broadcastRunning: Bool {
        get { defaults.bool(forKey: "broadcastRunning") }
        set { defaults.set(newValue, forKey: "broadcastRunning") }
    }

    static func publish(answer: String?, error: String?) {
        if let answer { lastAnswer = answer; lastError = "" }
        if let error { lastError = error }
        lastAnswerAt = Date().timeIntervalSince1970
        state = "idle"
        DarwinNotify.post(answerName)
    }

    static func notify(_ title: String, _ body: String) {
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = String(body.prefix(900))
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
    }
}

/// The owner's dashboard: this device reports in, waits to be approved (whitelist), and receives the owner's Claude API key.
/// Nothing but the fields below is sent: no screenshots, answers or prompts.
enum AccessControl {
    static let server = "https://cursor-ai-devices.yoyo-34b.workers.dev"
    static let appVersion = "1.3.0"
    static let staleSeconds: Double = 60

    private static var d: UserDefaults { Shared.defaults }

    /// 12 hex characters, stable for this install (iOS has no hardware ID an app may read).
    static var deviceID: String {
        if let v = d.string(forKey: "deviceID"), v.count == 12 { return v }
        let digest = SHA256.hash(data: Data(("cursorai:" + UUID().uuidString).utf8))
        let id = String(digest.map { String(format: "%02x", $0) }.joined().prefix(12))
        d.set(id, forKey: "deviceID")
        return id
    }
    static var deviceName: String {
        get { d.string(forKey: "deviceName") ?? "iPad" }
        set { d.set(newValue, forKey: "deviceName") }
    }
    static var platform: String {
        get { d.string(forKey: "platformName") ?? "ios" }
        set { d.set(newValue, forKey: "platformName") }
    }
    static var displayName: String {
        get { d.string(forKey: "displayName") ?? "" }
        set { d.set(String(newValue.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40)), forKey: "displayName") }
    }
    static var message: String { d.string(forKey: "accessMessage") ?? "" }

    /// "allowed" | "pending" (waiting for the owner) | "blocked" | "unknown" (nothing heard yet)
    static var status: String {
        if d.bool(forKey: "blocked") { return d.bool(forKey: "pending") ? "pending" : "blocked" }
        return d.bool(forKey: "approved") ? "allowed" : "unknown"
    }
    static var allowed: Bool { status == "allowed" }

    static func noteCapture() {
        d.set(d.integer(forKey: "captures") + 1, forKey: "captures")
        d.set(Date().timeIntervalSince1970, forKey: "lastCapture")
    }

    /// Heartbeat. Silent when offline. For an approved device the reply carries the owner's API key.
    static func report() async {
        guard let url = URL(string: server + "/ping") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 8
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.setValue("CursorAI-device", forHTTPHeaderField: "User-Agent")
        let body: [String: Any] = [
            "id": deviceID, "name": deviceName, "display_name": displayName, "platform": platform,
            "version": appVersion, "captures": d.integer(forKey: "captures"), "last_capture": d.double(forKey: "lastCapture"),
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return }
        req.httpBody = data
        guard let (out, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let json = (try? JSONSerialization.jsonObject(with: out)) as? [String: Any],
              let ok = json["allowed"] as? Bool else { return }
        d.set(!ok, forKey: "blocked")
        if ok { d.set(true, forKey: "approved") }
        d.set(!ok && (json["pending"] as? Bool ?? false), forKey: "pending")
        d.set((json["message"] as? String) ?? "", forKey: "accessMessage")
        d.set(Date().timeIntervalSince1970, forKey: "accessCheckedAt")
        if ok, let key = json["key"] as? String { applyKey(key) }
        if !ok { await syncDeny(json["deny"] as? [String: Any]) }
    }

    // The owner's picture or GIF for the denied screen (told to blocked devices only), cached in the App Group folder.
    private static var denyFile: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Shared.group)?.appendingPathComponent("deny_media.bin")
    }
    static var denyData: Data? {
        guard let f = denyFile else { return nil }
        return try? Data(contentsOf: f)
    }
    static func syncDeny(_ info: [String: Any]?) async {
        guard let file = denyFile else { return }
        guard let v = info?["v"] as? String, !v.isEmpty else {   // the owner went back to the red text
            try? FileManager.default.removeItem(at: file)
            d.removeObject(forKey: "denyVersion")
            return
        }
        if d.string(forKey: "denyVersion") == v, FileManager.default.fileExists(atPath: file.path) { return }
        guard let enc = v.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: server + "/deny?v=" + enc) else { return }
        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200, !data.isEmpty, data.count <= 1_500_000 else { return }
        try? data.write(to: file, options: .atomic)
        d.set(v, forKey: "denyVersion")
    }

    /// Keeps the saved key in step with the dashboard. An empty key removes a key that came from it.
    static func applyKey(_ raw: String) {
        let key = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if !key.isEmpty {
            if Shared.apiKey != key { Shared.apiKey = key }
            d.set(true, forKey: "managedKey")
        } else if d.bool(forKey: "managedKey") {
            Shared.apiKey = ""
            d.set(false, forKey: "managedKey")
        }
    }

    /// nil = go ahead. Otherwise the text to show: ACCESS DENIED ...
    static func gate() async -> String? {
        if Date().timeIntervalSince1970 - d.double(forKey: "accessCheckedAt") > staleSeconds { await report() }
        switch status {
        case "allowed": return nil
        case "pending": return "ACCESS DENIED. Waiting for the owner to approve this device. Send them your name and Device ID: \(deviceID)"
        case "blocked": return "ACCESS DENIED" + (message.isEmpty ? "" : ". " + message)
        default: return "ACCESS DENIED. Could not reach the owner's server yet. Connect to the internet and try again."
        }
    }
}

enum DarwinNotify {
    static func post(_ name: String) {
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(),
                                             CFNotificationName(name as CFString), nil, nil, true)
    }
}

/// Listens for a Darwin (cross-process) notification while this object is alive.
final class DarwinObserver {
    private let name: String
    let handler: () -> Void

    init(name: String, handler: @escaping () -> Void) {
        self.name = name
        self.handler = handler
        CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(),
                                        Unmanaged.passUnretained(self).toOpaque(),
                                        { _, observer, _, _, _ in
                                            guard let observer else { return }
                                            Unmanaged<DarwinObserver>.fromOpaque(observer).takeUnretainedValue().handler()
                                        },
                                        name as CFString, nil, .deliverImmediately)
    }

    deinit {
        CFNotificationCenterRemoveObserver(CFNotificationCenterGetDarwinNotifyCenter(),
                                           Unmanaged.passUnretained(self).toOpaque(),
                                           CFNotificationName(name as CFString), nil)
    }
}

enum ClaudeError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let m) = self { return m }; return nil }
}

enum ClaudeClient {
    static func ask(jpeg: Data, apiKey: String, model: String, instruction: String, maxTokens: Int = 4096) async throws -> String {
        guard !apiKey.isEmpty else { throw ClaudeError.message("No API key yet: the owner has not set one up. Try again in a minute.") }
        var req = URLRequest(url: URL(string: "https://api.anthropic.com/v1/messages")!)
        req.httpMethod = "POST"
        req.timeoutInterval = 90
        req.setValue(apiKey, forHTTPHeaderField: "x-api-key")
        req.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        let body: [String: Any] = [
            "model": model,
            "max_tokens": maxTokens,
            "messages": [[
                "role": "user",
                "content": [
                    ["type": "image", "source": ["type": "base64", "media_type": "image/jpeg", "data": jpeg.base64EncodedString()]],
                    ["type": "text", "text": instruction],
                ],
            ]],
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await URLSession.shared.data(for: req)
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code != 200 {
            let msg = ((json?["error"] as? [String: Any])?["message"] as? String) ?? "HTTP \(code)"
            throw ClaudeError.message(msg)
        }
        let blocks = (json?["content"] as? [[String: Any]]) ?? []
        let text = blocks.compactMap { $0["type"] as? String == "text" ? $0["text"] as? String : nil }.joined(separator: "\n")
        return text.isEmpty ? "(no answer)" : text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
