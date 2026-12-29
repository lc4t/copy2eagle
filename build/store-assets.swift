import AppKit

// 在新画布中排版实际 Eagle 面板。界面截图只做等比放置，不裁切或重绘控件。
let args = CommandLine.arguments
let coverOnly = args.count == 5 && args[1] == "--cover-only"
let english = args.count == 7 && args[6] == "--en"
guard coverOnly || english || args.count == 6 else {
    fatalError("Usage: store-assets.swift <background> <enabled> <result> <settings> <output-dir> [--en]")
}

func color(_ rgb: UInt32, _ alpha: CGFloat = 1) -> NSColor {
    NSColor(red: CGFloat(rgb >> 16 & 255) / 255, green: CGFloat(rgb >> 8 & 255) / 255,
            blue: CGFloat(rgb & 255) / 255, alpha: alpha)
}

func load(_ path: String) -> NSImage {
    guard let image = NSImage(contentsOfFile: path), let rep = image.representations.first else {
        fatalError("Cannot load \(path)")
    }
    image.size = NSSize(width: rep.pixelsWide, height: rep.pixelsHigh)
    return image
}

let navy = color(0x102849)
let body = color(0x385370)
let accent = color(0x1265CE)
let canvas = NSSize(width: 1280, height: 800)
let cover = NSSize(width: 1800, height: 1200)
let source = load(coverOnly ? args[2] : args[1])
let result = load(args[3])
let logo = load("logo.png")
let out = URL(fileURLWithPath: coverOnly ? args[4] : args[5])

func page(_ size: NSSize, to url: URL, draw: () -> Void) throws {
    let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: Int(size.width), pixelsHigh: Int(size.height),
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
    )!
    bitmap.size = size
    let context = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    context.imageInterpolation = .high
    color(0xF2F7FF).setFill()
    NSBezierPath(rect: NSRect(origin: .zero, size: size)).fill()
    draw()
    context.flushGraphics()
    NSGraphicsContext.restoreGraphicsState()
    try bitmap.representation(using: .png, properties: [:])!.write(to: url, options: .atomic)
}

// 固定换行，超过安全边距时直接让构建报错。
func line(_ text: String, x: CGFloat, y: CGFloat, width: CGFloat, size: CGFloat,
          weight: NSFont.Weight, ink: NSColor, height: CGFloat = 800) {
    let attrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: size, weight: weight),
                                              .foregroundColor: ink]
    let string = text as NSString
    let bounds = string.size(withAttributes: attrs)
    precondition(bounds.width <= width && y + bounds.height <= height, "Text overflow \(text)")
    string.draw(at: NSPoint(x: x, y: height - y - bounds.height), withAttributes: attrs)
}

func panel(_ shot: NSImage, x: CGFloat, y: CGFloat, width: CGFloat, pageHeight: CGFloat) {
    let height = width * shot.size.height / shot.size.width
    precondition(y >= 0 && y + height <= pageHeight, "Panel overflow")
    let rect = NSRect(x: x, y: pageHeight - y - height, width: width, height: height)
    let radius: CGFloat = 18
    let backing = NSBezierPath(roundedRect: rect.insetBy(dx: -5, dy: -5), xRadius: radius, yRadius: radius)
    NSGraphicsContext.saveGraphicsState()
    let shadow = NSShadow()
    shadow.shadowColor = color(0x112C52, 0.25)
    shadow.shadowBlurRadius = 34
    shadow.shadowOffset = NSSize(width: 0, height: -15)
    shadow.set()
    color(0x1F1F1F).setFill()
    backing.fill()
    NSGraphicsContext.restoreGraphicsState()
    shot.draw(in: rect)
}

func makeCover(to url: URL) throws {
    try page(cover, to: url) {
        let w = cover.height * source.size.width / source.size.height
        source.draw(in: NSRect(x: (cover.width - w) / 2, y: 0, width: w, height: cover.height))
        logo.draw(in: NSRect(x: 108, y: 826, width: 150, height: 150))
        line("Eagle  ·  macOS  /  Windows", x: 280, y: 276, width: 600,
             size: 36, weight: .semibold, ink: accent, height: 1200)
        if english {
            line("Clipboard Image", x: 122, y: 396, width: 850, size: 96, weight: .bold, ink: navy, height: 1200)
            line("Archive", x: 122, y: 504, width: 850, size: 96, weight: .bold, ink: navy, height: 1200)
            line("Save copied images and screenshots", x: 128, y: 682, width: 855, size: 43, weight: .medium, ink: body, height: 1200)
            line("to one Eagle folder.", x: 128, y: 742, width: 855, size: 43, weight: .medium, ink: body, height: 1200)
        } else {
            line("剪贴板图片留存", x: 122, y: 423, width: 858, size: 103, weight: .bold, ink: navy, height: 1200)
            line("复制图片或框选截图，", x: 130, y: 633, width: 804, size: 50, weight: .medium, ink: body, height: 1200)
            line("自动存进指定的 Eagle 文件夹。", x: 130, y: 709, width: 820, size: 50, weight: .medium, ink: body, height: 1200)
        }
        let width: CGFloat = 610
        let y = (cover.height - width * result.size.height / result.size.width) / 2
        panel(result, x: 1045, y: y, width: width, pageHeight: cover.height)
        line(english ? "Shown on macOS" : "图为 macOS 界面", x: 1233, y: 1074, width: 380,
             size: 28, weight: .medium, ink: body, height: cover.height)
    }
}

func feature(_ number: String, title: String, caption: [String], shot: NSImage, file: String) throws {
    try page(canvas, to: out.appendingPathComponent(file)) {
        let width: CGFloat = min(456, 692 * shot.size.width / shot.size.height)
        let height = width * shot.size.height / shot.size.width
        panel(shot, x: 968 - width / 2, y: (800 - height) / 2, width: width, pageHeight: 800)
        line(number, x: 82, y: 152, width: 62, size: 28, weight: .bold, ink: accent)
        accent.setFill()
        NSBezierPath(rect: NSRect(x: 146, y: 630, width: 50, height: 2)).fill()
        line(english ? "Clipboard Image Archive  /  macOS" : "剪贴板图片留存  /  macOS 界面", x: 216, y: 153, width: 460, size: 25, weight: .medium, ink: body)
        line(title, x: 80, y: 260, width: 600, size: 55, weight: .bold, ink: navy)
        for (i, text) in caption.enumerated() {
            line(text, x: 84, y: 382 + CGFloat(i * 52), width: 595, size: 27, weight: .regular, ink: body)
        }
    }
}

if coverOnly {
    try makeCover(to: out)
} else {
    let enabled = load(args[2])
    let settings = load(args[4])
    try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    if english {
        try makeCover(to: out.appendingPathComponent("cover-en-1800x1200.png"))
        try feature("01", title: "Start auto-save", caption: [
            "Choose a folder under “Save to”.",
            "Turn on “Auto-save copied images”.",
            "When you see “Running”, copy an image."
        ], shot: enabled, file: "screenshot-en-01-overview.png")
        try feature("02", title: "Find saved images", caption: [
            "On macOS, click “Take Screenshot”.",
            "On Windows, press Win+Shift+S.",
            "Click a recent save to find it in Eagle."
        ], shot: result, file: "screenshot-en-02-eagle-result.png")
        try feature("03", title: "Copy local files", caption: [
            "In Settings, turn on “Save copied image files”.",
            "In Finder, select files and press Cmd+C.",
            "In File Explorer, use Ctrl+C."
        ], shot: settings, file: "screenshot-en-03-settings.png")
    } else {
        try makeCover(to: out.appendingPathComponent("cover-1800x1200.png"))
        try feature("01", title: "开启自动保存", caption: [
            "先选择一个 Eagle 文件夹，",
            "再打开「自动保存复制的图片」。",
            "看到「正在运行」后，就可以复制图片了。"
        ], shot: enabled, file: "screenshot-01-overview.png")
        try feature("02", title: "查看刚保存的图片", caption: [
            "macOS 上点「立即截图」框选。",
            "Windows 上按 Win+Shift+S 框选。",
            "点「最近保存」里的记录，在 Eagle 中查看。"
        ], shot: result, file: "screenshot-02-eagle-result.png")
        try feature("03", title: "批量保存本机图片", caption: [
            "打开「设置」里的「保存复制的图片文件」。",
            "在 Finder 选好图片，按 Cmd+C。",
            "在资源管理器里选好图片，按 Ctrl+C。"
        ], shot: settings, file: "screenshot-03-settings.png")
    }
}
