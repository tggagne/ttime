import Cocoa
import WebKit

func makeAppIcon() -> NSImage {
    let size = NSSize(width: 256, height: 256)
    let img = NSImage(size: size)
    img.lockFocus()

    let rect = NSRect(origin: .zero, size: size).insetBy(dx: 14, dy: 14)
    let bgPath = NSBezierPath(roundedRect: rect, xRadius: 52, yRadius: 52)
    let gradient = NSGradient(
        starting: NSColor(calibratedRed: 0.13, green: 0.16, blue: 0.22, alpha: 1.0),
        ending: NSColor(calibratedRed: 0.08, green: 0.09, blue: 0.13, alpha: 1.0)
    )
    gradient?.draw(in: bgPath, angle: -90)

    NSColor(calibratedRed: 0.28, green: 0.34, blue: 0.45, alpha: 0.8).setStroke()
    bgPath.lineWidth = 4
    bgPath.stroke()

    // Stopwatch crown button
    let crown = NSBezierPath(roundedRect: NSRect(x: 112, y: 196, width: 32, height: 14), xRadius: 5, yRadius: 5)
    NSColor(calibratedRed: 0.38, green: 0.65, blue: 0.98, alpha: 1.0).setFill()
    crown.fill()

    // Outer timer circle
    let circleRect = NSRect(x: 56, y: 46, width: 144, height: 144)
    let circle = NSBezierPath(ovalIn: circleRect)
    NSColor(calibratedRed: 0.38, green: 0.65, blue: 0.98, alpha: 1.0).setStroke()
    circle.lineWidth = 12
    circle.stroke()

    // Green progress arc highlight
    let arc = NSBezierPath()
    arc.appendArc(withCenter: NSPoint(x: 128, y: 118), radius: 72, startAngle: 90, endAngle: -30, clockwise: true)
    NSColor(calibratedRed: 0.16, green: 0.80, blue: 0.52, alpha: 1.0).setStroke()
    arc.lineWidth = 12
    arc.lineCapStyle = .round
    arc.stroke()

    // Clock hands
    let hand = NSBezierPath()
    hand.move(to: NSPoint(x: 128, y: 118))
    hand.line(to: NSPoint(x: 128, y: 164))
    hand.move(to: NSPoint(x: 128, y: 118))
    hand.line(to: NSPoint(x: 162, y: 102))
    NSColor.white.setStroke()
    hand.lineWidth = 10
    hand.lineCapStyle = .round
    hand.stroke()

    // Center dot
    let dot = NSBezierPath(ovalIn: NSRect(x: 118, y: 108, width: 20, height: 20))
    NSColor.white.setFill()
    dot.fill()

    img.unlockFocus()
    return img
}

class TitlebarDragView: NSView {
    override var mouseDownCanMoveWindow: Bool { true }

    override func hitTest(_ point: NSPoint) -> NSView? {
        let local = convert(point, from: superview)
        guard bounds.contains(local) else { return nil }
        // Leave the right-side header buttons (Clear completed, pin, close) clickable in WKWebView.
        if local.x >= bounds.width - 210 {
            return nil
        }
        return self
    }

    override func mouseDown(with event: NSEvent) {
        window?.perform(NSSelectorFromString("performWindowDragWithEvent:"), with: event)
    }
}

class TTimeAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var webView: WKWebView!
    var statusItem: NSStatusItem!
    var onTopMenuItem: NSMenuItem?
    var statusOnTopItem: NSMenuItem?

    var targetURL: URL
    var alwaysOnTop: Bool
    var activateOnLaunch: Bool
    var appVersion: String

    init(url: URL, alwaysOnTop: Bool, activateOnLaunch: Bool, appVersion: String) {
        self.targetURL = url
        self.alwaysOnTop = alwaysOnTop
        self.activateOnLaunch = activateOnLaunch
        self.appVersion = appVersion
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.applicationIconImage = makeAppIcon()
        setupMainMenu()
        setupStatusBar()
        setupWindow()
    }

    func setupMainMenu() {
        let mainMenu = NSMenu()

        // App menu ("ttime")
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu(title: "ttime")
        appMenu.addItem(withTitle: "About ttime", action: #selector(showAbout(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())

        let pinItem = NSMenuItem(title: "Always on Top", action: #selector(toggleAlwaysOnTopFromMenu(_:)), keyEquivalent: "t")
        pinItem.keyEquivalentModifierMask = [.command, .option]
        pinItem.state = alwaysOnTop ? .on : .off
        appMenu.addItem(pinItem)
        self.onTopMenuItem = pinItem

        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Hide ttime", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = NSMenuItem(title: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(hideOthers)
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Quit ttime", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        // Edit menu (enables Cmd+C/V/X/A and Cmd+F filter shortcut)
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "Filter Rows…", action: #selector(focusFilter(_:)), keyEquivalent: "f")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        // Window menu
        let windowMenuItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Show ttime", action: #selector(showWindowFromMenu(_:)), keyEquivalent: "0")
        windowMenu.addItem(NSMenuItem.separator())
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(NSMenuItem.separator())
        windowMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenuItem.submenu = windowMenu
        mainMenu.addItem(windowMenuItem)

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = windowMenu
    }

    func setupStatusBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            button.title = "⏱"
            button.toolTip = "ttime"
        }

        let menu = NSMenu()
        menu.addItem(withTitle: "Show ttime", action: #selector(showWindowFromMenu(_:)), keyEquivalent: "")
        let pinItem = NSMenuItem(title: "Always on Top", action: #selector(toggleAlwaysOnTopFromMenu(_:)), keyEquivalent: "")
        pinItem.state = alwaysOnTop ? .on : .off
        menu.addItem(pinItem)
        self.statusOnTopItem = pinItem
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "About ttime", action: #selector(showAbout(_:)), keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "Quit ttime", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        statusItem.menu = menu
    }

    func setupWindow() {
        let contentRect = NSRect(x: 0, y: 0, width: 840, height: 480)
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
        window.minSize = NSSize(width: 560, height: 300)
        window.backgroundColor = NSColor(calibratedRed: 0.09, green: 0.10, blue: 0.12, alpha: 1.0)
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.isReleasedWhenClosed = false
        window.delegate = self

        // Hide default traffic lights so the compact header matches the clean toolbar look
        window.standardWindowButton(.closeButton)?.isHidden = true
        window.standardWindowButton(.miniaturizeButton)?.isHidden = true
        window.standardWindowButton(.zoomButton)?.isHidden = true

        if !window.setFrameUsingName("TTimeFloatingWindowV2") {
            if let screen = NSScreen.main {
                let visible = screen.visibleFrame
                let x = visible.maxX - contentRect.width - 28
                let y = visible.maxY - contentRect.height - 28
                window.setFrameOrigin(NSPoint(x: x, y: y))
            } else {
                window.center()
            }
        }
        window.setFrameAutosaveName("TTimeFloatingWindowV2")

        applyAlwaysOnTop(alwaysOnTop)

        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "ttime")

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView?.addSubview(webView)

        let contentBounds = window.contentView!.bounds
        let dragHeight: CGFloat = 42
        let dragView = TitlebarDragView(frame: NSRect(
            x: 0,
            y: contentBounds.height - dragHeight,
            width: contentBounds.width,
            height: dragHeight
        ))
        dragView.autoresizingMask = [.width, .minYMargin]
        window.contentView?.addSubview(dragView)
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
        window?.level = enabled ? .floating : .normal
        onTopMenuItem?.state = enabled ? .on : .off
        statusOnTopItem?.state = enabled ? .on : .off
    }

    @objc func showAbout(_ sender: Any?) {
        NSApp.activate(ignoringOtherApps: true)
        let credits = NSAttributedString(
            string: "Drop-in time replacement with live floating dialog, concurrent runs, and history.\nhttps://github.com/tggagne/ttime",
            attributes: [
                .font: NSFont.systemFont(ofSize: 11),
                .foregroundColor: NSColor.secondaryLabelColor
            ]
        )
        NSApp.orderFrontStandardAboutPanel(options: [
            .applicationName: "ttime",
            .applicationVersion: appVersion,
            .version: "",
            .credits: credits,
            .applicationIcon: NSApp.applicationIconImage as Any
        ])
    }

    @objc func showWindowFromMenu(_ sender: Any?) {
        if window.isMiniaturized {
            window.deminiaturize(nil)
        }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    @objc func toggleAlwaysOnTopFromMenu(_ sender: Any?) {
        let next = !alwaysOnTop
        applyAlwaysOnTop(next)
        let js = "window.ttimeSetAlwaysOnTop && window.ttimeSetAlwaysOnTop(\(next ? "true" : "false"));"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    @objc func focusFilter(_ sender: Any?) {
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        webView?.evaluateJavaScript("window.ttimeFocusFilter && window.ttimeFocusFilter();", completionHandler: nil)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showWindowFromMenu(nil)
        return true
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "ttime", let body = message.body as? [String: Any] else { return }
        guard let action = body["action"] as? String else { return }

        if action == "startDrag" {
            if (NSEvent.pressedMouseButtons & 1) != 0,
               let event = NSApp.currentEvent,
               event.type == .leftMouseDown || event.type == .leftMouseDragged {
                self.window.perform(NSSelectorFromString("performWindowDragWithEvent:"), with: event)
            }
            return
        }

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            switch action {
            case "setAlwaysOnTop":
                if let val = body["value"] as? Bool {
                    self.applyAlwaysOnTop(val)
                }
            case "setRunningCount":
                if let count = body["count"] as? Int {
                    self.statusItem?.button?.title = count > 0 ? "⏱ \(count)" : "⏱"
                }
            case "copy":
                let pb = NSPasteboard.general
                pb.clearContents()
                if let html = body["html"] as? String, !html.isEmpty {
                    pb.setString(html, forType: .html)
                }
                if let text = body["text"] as? String {
                    pb.setString(text, forType: .string)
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
                self.window.orderOut(nil)
            default:
                break
            }
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        window.orderOut(nil)
        return false
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return false
    }
}

// Parse CLI arguments
var urlString = "http://127.0.0.1:47821/"
var onTop = true
var activate = false
var versionStr = "1.0.0"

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
    case "--version":
        if i + 1 < args.count {
            versionStr = args[i + 1]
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
app.setActivationPolicy(.regular)
let delegate = TTimeAppDelegate(url: url, alwaysOnTop: onTop, activateOnLaunch: activate, appVersion: versionStr)
app.delegate = delegate
app.run()
