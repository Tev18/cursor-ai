import SwiftUI
import ReplayKit
import ImageIO

let gold = Color(red: 0.831, green: 0.686, blue: 0.216)

struct BroadcastPicker: UIViewRepresentable {
    func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
        let v = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 56, height: 56))
        v.preferredExtension = (Bundle.main.bundleIdentifier ?? "com.yousef.cursorai") + ".broadcast"
        v.showsMicrophoneButton = false
        return v
    }
    func updateUIView(_ uiView: RPSystemBroadcastPickerView, context: Context) {}
}

/// Shows the owner's picture, or plays their GIF, on the denied screen.
struct DenyImageView: UIViewRepresentable {
    let data: Data

    final class Coordinator { var loadedBytes = -1 }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> UIImageView {
        let v = UIImageView()
        v.contentMode = .scaleAspectFit
        v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        v.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        return v
    }

    func updateUIView(_ v: UIImageView, context: Context) {
        if context.coordinator.loadedBytes == data.count { return }   // already showing this file; do not restart the GIF
        context.coordinator.loadedBytes = data.count
        guard let src = CGImageSourceCreateWithData(data as CFData, nil) else { return }
        let n = min(CGImageSourceGetCount(src), 150)
        var images: [UIImage] = []
        var total = 0.0
        for i in 0..<n {
            guard let cg = CGImageSourceCreateImageAtIndex(src, i, nil) else { continue }
            images.append(UIImage(cgImage: cg))
            var delay = 0.1
            if let props = CGImageSourceCopyPropertiesAtIndex(src, i, nil) as? [CFString: Any],
               let gif = props[kCGImagePropertyGIFDictionary] as? [CFString: Any] {
                delay = (gif[kCGImagePropertyGIFUnclampedDelayTime] as? Double) ?? (gif[kCGImagePropertyGIFDelayTime] as? Double) ?? 0.1
            }
            total += max(delay, 0.03)
        }
        if images.count > 1 {
            v.animationImages = images
            v.animationDuration = total
            v.animationRepeatCount = 0
            v.startAnimating()
        } else {
            v.animationImages = nil
            v.image = images.first
        }
    }
}

struct ContentView: View {
    @State private var keyReady = !Shared.apiKey.isEmpty
    @State private var accessStatus = AccessControl.status
    @State private var accessMessage = AccessControl.message
    @State private var displayName = AccessControl.displayName
    @State private var denyData: Data? = AccessControl.denyData
    @State private var model = Shared.model
    @State private var instruction = Shared.instruction
    @State private var scale = Shared.popupScale
    @State private var answer = Shared.lastAnswer
    @State private var error = Shared.lastError
    @State private var answeredAt = Shared.lastAnswerAt
    @State private var thinking = Shared.state == "thinking"
    @State private var running = Shared.broadcastRunning
    @State private var observer: DarwinObserver?

    var body: some View {
        NavigationStack {
            Form {
                Section("Answer") {
                    if thinking {
                        HStack { ProgressView(); Text("Asking Claude…").foregroundStyle(.secondary) }
                    } else if !error.isEmpty && answer.isEmpty {
                        Text(error).foregroundStyle(.red)
                    } else if answer.isEmpty {
                        Text("No answer yet. Start the broadcast, then run “Ask about screen”.").foregroundStyle(.secondary)
                    } else {
                        Text(answer)
                            .font(.system(size: 22 * scale, weight: .bold))
                            .textSelection(.enabled)
                        if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(.red) }
                        if answeredAt > 0 {
                            Text(Date(timeIntervalSince1970: answeredAt).formatted(date: .omitted, time: .standard))
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                        Button("Copy answer") { UIPasteboard.general.string = answer }
                    }
                    Button {
                        if Shared.broadcastRunning { DarwinNotify.post(Shared.captureName) }
                        else { error = "Start the broadcast first." }
                    } label: { Label("Ask about the screen now", systemImage: "viewfinder") }
                        .disabled(thinking)
                }

                Section {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Screen broadcast")
                            Text(running ? "Running (red indicator shows)" : "Off - tap the icon, then Start Broadcast")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer()
                        BroadcastPicker().frame(width: 56, height: 56)
                    }
                } header: { Text("Capture") } footer: {
                    Text("While it runs, the newest screen frame is kept in memory only. There is no flash and no sound. Add the “Ask about screen” Shortcut to Control Center, the Home Screen, or the Action Button to trigger it from any app. Open this app in Slide Over or Stage Manager to see answers floating over other apps.")
                }

                Section {
                    HStack {
                        Text("API key")
                        Spacer()
                        Text(keyReady ? "Provided by the owner" : "Waiting for the owner's key")
                            .foregroundStyle(keyReady ? Color.green : Color.secondary)
                    }
                    Picker("Model", selection: $model) {
                        ForEach(Shared.models, id: \.self) { Text($0).tag($0) }
                    }
                    VStack(alignment: .leading) {
                        Text("Prompt").font(.footnote).foregroundStyle(.secondary)
                        TextEditor(text: $instruction).frame(minHeight: 90)
                    }
                    Button("Reset prompt") { instruction = Shared.defaultInstruction }
                } header: { Text("Claude") } footer: {
                    Text("The owner of this app provides the API key. There is nothing to enter.")
                }

                Section {
                    HStack {
                        Text("Status")
                        Spacer()
                        Text(accessLabel).foregroundStyle(accessStatus == "allowed" ? Color.green : Color.secondary)
                    }
                    HStack {
                        Text("Device ID")
                        Spacer()
                        Text(AccessControl.deviceID).font(.system(.body, design: .monospaced)).foregroundStyle(.secondary)
                        Button("Copy") { UIPasteboard.general.string = AccessControl.deviceID }.buttonStyle(.borderless)
                    }
                    HStack {
                        Text("Your name")
                        TextField("Shown to the owner", text: $displayName)
                            .multilineTextAlignment(.trailing)
                            .submitLabel(.done)
                    }
                } header: { Text("Device access") } footer: {
                    Text("To manage access, this app reports your name, device name, Device ID, system, app version, how many captures you took and when you were last active. Screenshots, answers and prompts are never sent.")
                }

                Section("Appearance") {
                    HStack {
                        Text("Popup Size")
                        Spacer()
                        Text("\(Int((scale * 100).rounded()))%").foregroundStyle(gold).bold()
                    }
                    Slider(value: $scale, in: 0.5...1.5, step: 0.05)
                }
            }
            .navigationTitle("Cursor AI")
            .tint(gold)
        }
        .overlay { if accessStatus == "blocked" || accessStatus == "pending" { deniedScreen } }
        .onChange(of: displayName) { _, v in AccessControl.displayName = v }
        .onChange(of: model) { _, v in Shared.model = v }
        .onChange(of: instruction) { _, v in Shared.instruction = v }
        .onChange(of: scale) { _, v in Shared.popupScale = (v * 20).rounded() / 20 }
        .onAppear {
            AccessControl.deviceName = UIDevice.current.name
            AccessControl.platform = UIDevice.current.userInterfaceIdiom == .pad ? "ipados" : "ios"
            checkAccess()
            refresh()
            observer = DarwinObserver(name: Shared.answerName) { DispatchQueue.main.async { refresh() } }
        }
        .onReceive(Timer.publish(every: 2, on: .main, in: .common).autoconnect()) { _ in refresh() }
        .onReceive(Timer.publish(every: 60, on: .main, in: .common).autoconnect()) { _ in checkAccess() }
    }

    private var accessLabel: String {
        switch accessStatus {
        case "allowed": return "Allowed"
        case "pending": return "Waiting for approval"
        case "blocked": return "Turned off"
        default: return "Checking…"
        }
    }

    /// Full-screen notice for a blocked (or not yet approved) device.
    private var deniedScreen: some View {
        ZStack {
            Color.black.opacity(0.92).ignoresSafeArea()
            VStack(spacing: 20) {
                if let denyData {
                    DenyImageView(data: denyData).frame(maxWidth: .infinity, maxHeight: 480)   // the owner's picture or GIF
                } else {
                    Text("ACCESS DENIED")
                        .font(.system(size: 72, weight: .heavy))
                        .foregroundStyle(Color.red)
                        .minimumScaleFactor(0.3)
                        .lineLimit(1)
                }
                if accessStatus == "pending" {
                    Text("Waiting for the owner to approve this device. Send them your name and this Device ID:")
                        .multilineTextAlignment(.center).foregroundStyle(.white.opacity(0.8))
                    Text(AccessControl.deviceID).font(.system(.title2, design: .monospaced)).foregroundStyle(.white)
                    Button("Copy Device ID") { UIPasteboard.general.string = AccessControl.deviceID }
                    TextField("Your name", text: $displayName)
                        .textFieldStyle(.roundedBorder).frame(maxWidth: 320)
                } else if !accessMessage.isEmpty {
                    Text(accessMessage).multilineTextAlignment(.center).foregroundStyle(.white.opacity(0.8))
                }
            }
            .padding(32)
        }
    }

    private func checkAccess() {
        Task {
            await AccessControl.report()
            await MainActor.run { refresh() }
        }
    }

    private func refresh() {
        answer = Shared.lastAnswer
        error = Shared.lastError
        answeredAt = Shared.lastAnswerAt
        thinking = Shared.state == "thinking"
        running = Shared.broadcastRunning
        keyReady = !Shared.apiKey.isEmpty
        accessStatus = AccessControl.status
        accessMessage = AccessControl.message
        if accessStatus == "blocked" || accessStatus == "pending" {
            let latest = AccessControl.denyData
            if latest?.count != denyData?.count { denyData = latest }
        }
    }
}
