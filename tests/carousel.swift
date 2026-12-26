// Run after python3 build.py with "swift tests/carousel.swift" on macOS.
import AppKit
import WebKit

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let folder = root.appendingPathComponent("dist/top.tyzhang.plugin.iinamediahub.iinaplugin")
let probe = try String(contentsOf: root.appendingPathComponent("tests/carousel.js"), encoding: .utf8)
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let configuration = WKWebViewConfiguration()
let host = """
    window.outbox = [];
    window.handlers = {};
    window.problems = [];
    window.addEventListener('error', e => problems.push(e.message));
    window.iina = {
      onMessage(name, handler) { handlers[name] = handler; },
      postMessage(event, data) { outbox.push({event, data}); }
    };
    window.motion = Object.assign(new EventTarget(), {matches:false});
    const originalMedia = window.matchMedia.bind(window);
    window.matchMedia = query => query.includes('prefers-reduced-motion') ? motion : originalMedia(query);
    """
configuration.userContentController.addUserScript(
    WKUserScript(source: host, injectionTime: .atDocumentStart, forMainFrameOnly: true))
let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 1210, height: 834), configuration: configuration)
let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: false)
window.contentView = view
// Leave one pixel on screen so WebKit paints frames without covering the workspace.
if let screen = NSScreen.main {
    window.ignoresMouseEvents = true
    window.hasShadow = false
    window.level = .floating
    window.setFrameOrigin(NSPoint(x: screen.frame.maxX - 1, y: screen.frame.minY + 1 - view.frame.height))
}
window.orderBack(nil)
class Delegate: NSObject, WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.callAsyncJavaScript(probe, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value):
                print(value ?? "OK")
                exit(0)
            case .failure(let error):
                print((error as NSError).userInfo)
                exit(1)
            }
        }
    }
}
let delegate = Delegate()
view.navigationDelegate = delegate
view.loadFileURL(folder.appendingPathComponent("library.html"), allowingReadAccessTo: folder)
DispatchQueue.main.asyncAfter(deadline: .now() + 25) { print("WebKit test timeout"); exit(2) }
app.run()
