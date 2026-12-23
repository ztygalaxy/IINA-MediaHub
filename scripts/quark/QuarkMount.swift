import AppKit
import CoreImage
import Foundation

final class QuarkMountWindow: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private let window = NSWindow(contentRect: NSRect(x:0,y:0,width:496,height:562),
        styleMask:[.titled,.closable,.miniaturizable], backing:.buffered, defer:false)
    private let title = NSTextField(labelWithString:"")
    private let summary = NSTextField(wrappingLabelWithString:"")
    private let graphic = NSImageView()
    private let action = NSButton()
    private let feedback = NSTextField(labelWithString:"")
    private let footer = NSTextField(wrappingLabelWithString:"")
    private var address: String?
    private var pasteVersion: Int?

    private func output(_ message:String) {
        FileHandle.standardOutput.write(Data((message+"\n").utf8))
    }

    func applicationDidFinishLaunching(_ n:Notification) {
        window.title = "MediaHub · 连接夸克网盘"
        window.isReleasedWhenClosed = false
        window.isRestorable = false
        window.delegate = self
        window.sharingType = .none
        let view = window.contentView!
        func label(_ field:NSTextField, _ y:CGFloat, _ h:CGFloat, _ size:CGFloat,
                   _ color:NSColor = .secondaryLabelColor, _ weight:NSFont.Weight = .regular) {
            field.font = .systemFont(ofSize:size,weight:weight)
            field.alignment = .center
            field.textColor = color
            field.frame = NSRect(x:24,y:y,width:448,height:h)
            view.addSubview(field)
        }
        label(title,506,32,22,.labelColor,.semibold)
        label(summary,451,48,14)
        label(feedback,82,20,12)
        label(footer,15,48,12)
        footer.stringValue = "使用夸克网页版会话，仅在本机只读访问。请勿分享挂载密钥。\n可最小化此窗口。关闭窗口将停止服务并中断播放。"
        graphic.frame = NSRect(x:83,y:124,width:330,height:330)
        graphic.imageScaling = .scaleNone
        graphic.imageAlignment = .alignCenter
        view.addSubview(graphic)
        action.target = self
        action.action = #selector(performAction)
        action.bezelStyle = .rounded
        action.controlSize = .large
        action.frame = NSRect(x:124,y:102,width:248,height:42)
        view.addSubview(action)
        loading()
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        output("ready")
        DispatchQueue.global().async {
            while let line = readLine() {
                DispatchQueue.main.async { self.receive(line) }
            }
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    private func code(_ link:String) -> NSImage? {
        guard link.utf8.count <= 1800, let u = URL(string:link),
              u.scheme == "https", u.user == nil, u.password == nil,
              u.port == nil || u.port == 443, let host = u.host?.lowercased(),
              host == "su.quark.cn",
              let f = CIFilter(name:"CIQRCodeGenerator") else { return nil }
        f.setValue(Data(link.utf8), forKey:"inputMessage")
        f.setValue("M", forKey:"inputCorrectionLevel")
        guard let qr = f.outputImage else {return nil}
        let box = qr.extent.insetBy(dx:-4,dy:-4)
        let white = CIImage(color: CIColor(red:1,green:1,blue:1)).cropped(to:box)
        let scale = floor(328 / box.width)
        guard scale >= 1 else { return nil }
        let result = qr.composited(over:white).transformed(by:CGAffineTransform(scaleX:scale,y:scale))
        guard let bitmap = CIContext().createCGImage(result,from:result.extent) else {return nil}
        return NSImage(cgImage:bitmap,size:result.extent.size)
    }

    private func status(_ heading:String, _ info:String, _ symbol:String, _ tint:NSColor = .systemBlue) {
        title.stringValue = heading
        summary.stringValue = info
        let conf = NSImage.SymbolConfiguration(pointSize:86,weight:.regular)
        graphic.image = NSImage(systemSymbolName:symbol,accessibilityDescription:heading)?.withSymbolConfiguration(conf)
        graphic.contentTintColor = tint
        action.isHidden = true
    }

    private func loading() {
        status("正在连接夸克网盘","正在请求夸克网页版的登录二维码…","icloud")
        feedback.stringValue = ""
    }

    private func failure(_ expired:Bool) {
        clearPasteboard()
        address = nil
        status(expired ? "二维码已失效" : "暂时无法连接夸克网盘",
               expired ? "请重新生成二维码并用夸克 App 扫码。" : "请检查网络或登录状态，稍后重试。",
               "exclamationmark.circle", .systemOrange)
        action.title = expired ? "重新生成二维码" : "重试"
        action.isHidden = false
        feedback.stringValue = ""
    }

    private func receive(_ line:String) {
        if line.hasPrefix("qr "), address == nil {
            guard let image = code(String(line.dropFirst(3))) else {failure(false); return}
            title.stringValue = "使用夸克 App 扫码登录"
            summary.stringValue = "打开手机夸克的「扫一扫」，扫描下方二维码。\n请核对登录账号和设备后在手机上确认。"
            graphic.contentTintColor = nil
            graphic.image = image
            action.isHidden = true
            feedback.stringValue = "等待扫码…"
        } else if line == "scanned", address == nil {
            status("扫码成功","请在手机夸克 App 中确认登录网页版。","iphone")
            feedback.stringValue = "等待手机确认…"
        } else if line == "expired" || line == "error" {
            failure(line == "expired")
        } else if line.hasPrefix("mounted ") {
            let value = String(line.dropFirst(8))
            guard value.range(of:#"^http://127\.0\.0\.1:[0-9]{1,5}/dav/[a-zA-Z0-9_-]{6,64}/?$"#,
                              options:.regularExpression) != nil,
                  let port = URL(string:value)?.port, (1...65535).contains(port)
            else {failure(false); return}
            clearPasteboard()
            address = value
            status("夸克网盘已登录","复制地址，粘贴到 MediaHub 设置里的「夸克网盘」。\n点击「连接并选择文件夹」，选择视频所在的目录。","checkmark.icloud", .systemGreen)
            action.title = "复制本机挂载地址"
            action.isHidden = false
            feedback.stringValue = "地址仅限本机使用，复制后 60 秒自动清除。"
        } else if line == "connected", address != nil {
            status("MediaHub 已连接","请在 MediaHub 中勾选一个或多个视频目录，点击「保存选择」。\n已保存目录时，可直接在片库中播放影片。","checkmark.circle",.systemGreen)
            action.isHidden = false
        } else if line == "streaming", address != nil {
            status("正在播放夸克原文件","原画播放中。可在 IINA 中控制播放或拖动进度。","play.circle")
            action.isHidden = false
        } else if line.hasPrefix("transcoded "), address != nil {
            let quality = String(line.dropFirst("transcoded ".count))
            let detail = quality.isEmpty ? "画质由夸克提供。" : "当前画质为 \(quality)。"
            status("正在播放夸克在线转码","\(detail)\n此视频使用夸克网页版提供的在线版本。","play.circle")
            action.isHidden = false
        }
    }

    @objc private func performAction() {
        guard let value = address else {loading(); output("begin"); return}
        let item = NSPasteboardItem()
        item.setData(Data(),forType:.init("org.nspasteboard.TransientType"))
        item.setData(Data(),forType:.init("org.nspasteboard.ConcealedType"))
        item.setString(value,forType:.string)
        let board = NSPasteboard.general
        board.prepareForNewContents(with:[.currentHostOnly])
        guard board.writeObjects([item]) else {feedback.stringValue = "未能复制，请重试。"; return}
        let stamp = board.changeCount
        pasteVersion = stamp
        feedback.stringValue = "已复制，60 秒内请粘贴到 MediaHub。"
        output("copied")
        DispatchQueue.main.asyncAfter(deadline:.now()+60) { [weak self] in
            guard let self = self, self.pasteVersion == stamp else {return}
            self.clearPasteboard()
            self.feedback.stringValue = "如需再次粘贴，请重新复制地址。"
        }
    }

    private func clearPasteboard() {
        guard let stamp = pasteVersion else {return}
        pasteVersion = nil
        let board = NSPasteboard.general
        if board.changeCount == stamp {
            board.prepareForNewContents(with:[.currentHostOnly])
        }
    }
    func applicationWillTerminate(_ n:Notification) { clearPasteboard(); address = nil }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard address != nil else { return true }
        let ask = NSAlert()
        ask.messageText = "要停止夸克网盘挂载吗？"
        ask.informativeText = "停止会中断播放，重新连接时需要扫码。如果只是想收起窗口，请选择最小化。"
        ask.addButton(withTitle:"最小化并保持连接")
        ask.addButton(withTitle:"停止挂载")
        if ask.runModal() == .alertFirstButtonReturn {
            window.miniaturize(nil)
            return false
        }
        return true
    }
    func windowWillClose(_ n:Notification) { NSApp.terminate(nil) }
}
let app = NSApplication.shared
let delegate = QuarkMountWindow()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
