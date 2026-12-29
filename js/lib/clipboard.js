/*
 * lib/clipboard.js — 剪贴板探测 + 按平台读取文件路径
 *
 * Eagle 提供 has(format) 和 readImage()，未公开通用 availableFormats / changeCount（K13）。
 * 这里实现 has() 多 format 候选探测 + shell-out 读取文件 URL 列表（K14）。
 */

const os = require('os')
const path = require('path')
const { execFile } = require('child_process')
const platform = require('./platform')

const {
  IMAGE_FORMAT_CANDIDATES,
  TEXT_FORMAT_CANDIDATES,
  IMAGE_FILE_EXTS,
} = require('./constants')

/**
 * 探测剪贴板里第一个匹配的图片 format。
 * @returns {{available:boolean, format:string|null}}
 */
function probeImageFormat() {
  if (!eagle.clipboard || typeof eagle.clipboard.has !== 'function') {
    return { available: false, format: null }
  }
  let available = false
  for (const fmt of IMAGE_FORMAT_CANDIDATES) {
    try {
      if (eagle.clipboard.has(fmt)) return { available: true, format: fmt }
      available = true
    } catch {
      // 不识别的 format 字符串 has() 可能抛错，忽略继续
    }
  }
  return { available, format: null }
}

function probeAnyFormat(candidates) {
  if (!eagle.clipboard || typeof eagle.clipboard.has !== 'function') return false
  for (const fmt of candidates) {
    try {
      if (eagle.clipboard.has(fmt)) return true
    } catch {}
  }
  return false
}

// 只有注入模拟执行器的测试才允许指定另一系统。分发版仅初始化本机适配器。
function readFileBatch(options = {}) {
  const host = os.platform()
  const name = options.platform || host
  if (name !== host && !options.execFile) return Promise.resolve({ paths: [] })
  const adapter = platform(name)
  if (name !== adapter.host || !adapter.readFileBatch) return Promise.resolve({ paths: [] })
  return adapter.readFileBatch(options.execFile || execFile)
}

async function readClipboardFilePaths(options) {
  return (await readFileBatch(options)).paths
}

function readChangeCount() {
  return platform().readChangeCount?.() ?? Promise.resolve(null)
}

function isImagePath(p) {
  if (typeof p !== 'string') return false
  return IMAGE_FILE_EXTS.has(path.extname(p).toLowerCase())
}

module.exports = {
  probeImageFormat,
  probeAnyFormat,
  readClipboardFilePaths,
  readFileBatch,
  readChangeCount,
  isImagePath,
  // 重新导出常量便于其他模块少 import 一次
  IMAGE_FORMAT_CANDIDATES,
  TEXT_FORMAT_CANDIDATES,
}
