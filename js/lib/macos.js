/*
 * macOS 平台实现。剪贴板序号、文件地址、云端占位状态和系统选区都在这里调用。
 */
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')
const { MULTI_FILE_MAX, SHELL_TIMEOUT_MS, SCREENSHOT_TIMEOUT_MS, ERROR_CODES } = require('./constants')

const fileFormats = ['public.file-url', 'NSFilenamesPboardType']

const hints = {
  zh: {
    multi: '在 Finder 按 Cmd+C 复制本机图片。\n每次最多检查 50 个文件。',
    capture: '当前系统不支持选区截图。',
    captureFailed: '截图失败。请在「隐私与安全性」中检查录屏权限。\n也可以按 ⌃⇧⌘4 将选区复制到剪贴板。',
    interval: '延长间隔有助于减少系统的剪贴板访问提示。\n空闲时每 5 秒检查一次。',
  },
  en: {
    multi: 'Select local images in Finder and press Cmd+C. Up to 50 files are checked per copy.',
    capture: 'Region capture is unavailable on this system.',
    captureFailed: 'Capture failed. Check Screen Recording in System Settings › Privacy & Security, or press ⌃⇧⌘4 to copy a selection.',
    interval: 'Idle checks run every 5 seconds. Longer active intervals can reduce macOS clipboard notices.',
  },
}

function readFileBatch(runFile) {
  return new Promise((resolve, reject) => {
    // AppleScript 的 «class furl» 只返回第一项。逐项读取文件 URL；
    // 路径通过 JSON 传递，不把换行当作文件边界，也不启动 Finder。
    const script = `
      ObjC.import('AppKit')
      const board = $.NSPasteboard.generalPasteboard
      const count = board.changeCount
      const items = board.pasteboardItems
      const files = []
      for (let i = 0; i < items.count && files.length < ${MULTI_FILE_MAX}; i++) {
        const value = items.objectAtIndex(i).stringForType('public.file-url')
        if (!value || !value.js) continue
        const url = $.NSURL.URLWithString(value)
        if (url.isFileURL) files.push(ObjC.unwrap(url.path))
      }
      JSON.stringify({ count, files: count === board.changeCount ? files : [] })
    `
    runFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', script],
      { timeout: SHELL_TIMEOUT_MS },
      (err, stdout) => {
        try {
          if (err) throw err
          const { count, files } = JSON.parse(stdout)
          // JXA 将 NSInteger 序列化为十进制字符串，部分系统返回数字。
          if (!Array.isArray(files) || !['number', 'string'].includes(typeof count) ||
              !/^\d+$/.test(String(count)) || !Number.isSafeInteger(Number(count))) {
            throw new Error('Invalid file list')
          }
          const paths = files.filter(file => typeof file === 'string' && path.isAbsolute(file)).slice(0, MULTI_FILE_MAX)
          resolve({ paths, changeCount: Number(count) })
        } catch (error) {
          eagle.log.warn(`[clipboard-watcher] file list unavailable: ${error.code || 'invalid response'}`)
          reject(new Error('Cannot read clipboard file list'))
        }
      }
    )
  })
}

// Eagle 未暴露 changeCount。按需读取 macOS 变更序号，不读取粘贴板内容。
// 默认同目录的小图按内容跳过重复。选区截图、大图、允许重复和基线检查才需要序号。
function readChangeCount() {
  if (os.platform() !== 'darwin') return Promise.resolve(null)
  return new Promise(resolve => {
    const script = "ObjC.import('AppKit'); $.NSPasteboard.generalPasteboard.changeCount"
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script],
      { timeout: SHELL_TIMEOUT_MS }, (err, stdout) => {
        const value = String(stdout || '').trim()
        resolve(!err && /^\d+$/.test(value) ? Number(value) : null)
      })
  })
}

const SF_DATALESS = 0x40000000 // macOS <sys/stat.h>，Node Stats 未公开 st_flags

// stat 不打开文件内容。拒绝链接、仅在云端的占位符和不完整的状态。
function checkFile(file) {
  const { problem } = require('./utils')
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/stat', ['-f', '%p %f %b %z', file], { timeout: SHELL_TIMEOUT_MS }, (err, stdout) => {
      const [mode, flags, blocks, size] = String(stdout || '').trim().split(' ')
      if (err || !/^100[0-7]{3}$/.test(mode) || !/^\d+$/.test(flags) ||
          (Number(flags) & SF_DATALESS) || !(Number(blocks) > 0 && Number(size) > 0)) {
        return reject(problem(ERROR_CODES.FILE_UNAVAILABLE))
      }
      resolve()
    })
  })
}

function checkMetadata(dir) {
  if (/\/(?:Mobile Documents|CloudStorage)\//.test(dir)) return checkFile(path.join(dir, 'metadata.json'))
}

function startCapture(done) {
  return execFile('/usr/sbin/screencapture', ['-ic'], { timeout: SCREENSHOT_TIMEOUT_MS }, done)
}

module.exports = { host: 'darwin', fileFormats, hints, readFileBatch, readChangeCount, checkFile, checkMetadata, startCapture }
