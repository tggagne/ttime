import Cocoa
import WebKit

class TTimeAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var webView: WKWebView!
    var targetURL: URL
    var alwaysOnTop: Bool
    var activateOnLaunch: Bool

    init(url: URL, alwaysOnTop: Bool, activateOnLaunch: Bool) {
        self.targetURL = url
        self.alwaysOnTop = alwaysOnTop
        self.activateOnLaunch = activateOnLaunch
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let contentRect = NSRect(x: 0, y: 0, width: 520, height: 420)
        let style: NSWindow.StyleMask = [
            .titled,
            .closable,
            .miniaturizable,
            .resizable,
            .fullSizeContentView
        ]

        window = NSWindow(
            contentRect: contentRect,
            styleMask: style,
            backing: .buffered,
            defer: false
        )
        window.title = "ttime"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = true
        window.minSize = NSSize(width: 380, height: 260)
        window.backgroundColor = NSColor(calibratedRed: 0.06, green: 0.07, blue: 0.09, alpha: 1.0)
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.delegate = self

        // Position near top-right on first launch, then persist via autosave
        if !window.setFrameUsingName("TTimeFloatingWindow") {
            if let screen = NSScreen.main {
                let visible = screen.visibleFrame
                let x = visible.maxX - contentRect.width - 24
                let y = visible.maxY - contentRect.height - 24
                window.setFrameOrigin(NSPoint(x: x, y: y))
            } else {
                window.center()
            }
        }
        window.setFrameAutosaveName("TTimeFloatingWindow")

        applyAlwaysOnTop(alwaysOnTop)

        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "ttime")

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView?.addSubview(webView)
        webView.load(URLRequest(url: targetURL))

        if activateOnLaunch {
            NSApp.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
        } else {
            window.orderFrontRegardless()
        }
    }

    func applyAlwaysOnTop(_ enabled: Bool) {
        alwaysOnTop = enabled
        window.level = enabled ? .floating : .normal
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "ttime", let body = message.body as? [String: Any] else { return }
        guard let action = body["action"] as? String else { return }

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            switch action {
            case "setAlwaysOnTop":
                if let val = body["value"] as? Bool {
                    self.applyAlwaysOnTop(val)
                }
            case "show":
                if self.window.isMiniaturized {
                    self.window.deminiaturize(nil)
                }
                let shouldActivate = (body["activate"] as? Bool) ?? false
                if let onTop = body["alwaysOnTop"] as? Bool {
                    self.applyAlwaysOnTop(onTop)
                }
                if shouldActivate {
                    NSApp.activate(ignoringOtherApps: true)
                    self.window.makeKeyAndOrderFront(nil)
                } else {
                    self.window.orderFrontRegardless()
                }
            case "close":
                self.window.close()
            default:
                break
            }
        }
    }

    func windowWillClose(_ notification: Notification) {
        NSApp.terminate(nil)
    }
}

// Parse CLI arguments
var urlString = "http://127.0.0.1:47821/"
var onTop = true
var activate = false

var i = 1
let args = CommandLine.arguments
while i < args.count {
    switch args[i] {
    case "--url":
        if i + 1 < args.count {
            urlString = args[i + 1]
            i += 1
        }
    case "--on-top":
        if i + 1 < args.count {
            onTop = (args[i + 1] == "true" || args[i + 1] == "1")
            i += 1
        }
    case "--activate":
        activate = true
    default:
        break
    }
    i += 1
}

guard let url = URL(string: urlString) else {
    fputs("ttime-ui: invalid URL: \(urlString)\n", stderr)
    exit(1)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = TTimeAppDelegate(url: url, alwaysOnTop: onTop, activateOnLaunch: activate)
app.delegate = delegate
app.run()
