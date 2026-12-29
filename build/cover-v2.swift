import Foundation

// 单独生成封面时与整套素材共用同一套排版。输入为原始的 Eagle 面板截图。
let args = CommandLine.arguments
guard args.count == 4 else {
    fatalError("Usage: cover-v2.swift <background> <result-panel> <output>")
}
let tool = Process()
tool.executableURL = URL(fileURLWithPath: "/usr/bin/swift")
let layout = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("store-assets.swift")
tool.arguments = [layout.path, "--cover-only", args[1], args[2], args[3]]
try tool.run()
tool.waitUntilExit()
exit(tool.terminationStatus)
