/*
 * lib/utils.js — 纯函数小工具，无副作用
 */

const os = require('os')

const platform = require('./platform')
const { trace } = platform()

function errorDetail(err, original = err?.stack || err) {
  return platform().errorDetail?.(err) ?? original
}

function problem(code) {
  const err = new Error(code)
  err.watcherCode = code
  return err
}

function pad(n) {
  return String(n).padStart(2, '0')
}

function nowStamp(d) {
  const t = d || new Date()
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`
}

function tmpFileStamp(d) {
  const t = d || new Date()
  return `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}-${String(t.getMilliseconds()).padStart(3, '0')}`
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 保留 ADR-002 的指纹。32 个 Base64 字符只取决于前 24 字节。
 * 用于轻量去重，相同长度和前缀的不同文件仍会碰撞。
 */
function computeHash(buffer) {
  if (!buffer || typeof buffer.length !== 'number') return null
  return hashFromPrefix(buffer.length, buffer)
}

function hashFromPrefix(size, buffer) {
  return `${size}_${buffer.slice(0, 24).toString('base64')}`
}

// PNG 签名、IHDR 长度与类型共 16 字节，余下 8 字节是大端像素宽高。
function pngHashFromItem(item) {
  if (String(item.ext).toLowerCase() !== 'png') return null
  const { size, width, height } = item
  if (!Number.isSafeInteger(size) || size < 24 ||
      ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 0x7fffffff)) return null
  const header = Buffer.alloc(24)
  header.write('89504e470d0a1a0a0000000d49484452', 'hex')
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(height, 20)
  return hashFromPrefix(size, header)
}

function getHostname() {
  try {
    const h = os.hostname()
    return typeof h === 'string' && h ? h : ''
  } catch {
    return ''
  }
}

function parseTags(input) {
  if (typeof input !== 'string') return []
  return input
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
}

/**
 * 命名模板渲染器（v1.5 / F13）。
 * 用法：renderTemplate('{source} {dims} {timestamp}', { source: 'Screenshot', dims: '1920x1080', timestamp: '...' })
 * - 空值 token 替换为空串后做 whitespace 合并
 * - 末尾去空白
 * - 缺失 token 当空处理（不抛错）
 *
 * 支持的 token 由调用方提供，不在此处硬编码。
 */
function renderTemplate(template, ctx) {
  if (typeof template !== 'string' || !template.trim()) return ''
  const safe = ctx && typeof ctx === 'object' ? ctx : {}
  return template
    .replace(/\{(\w+)\}/g, (_, key) => {
      const v = safe[key]
      return v == null ? '' : String(v)
    })
    .replace(/\s+/g, ' ')
    .trim()
}

function shortDate(d) {
  const t = d || new Date()
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`
}

function shortTime(d) {
  const t = d || new Date()
  return `${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`
}

module.exports = {
  trace,
  errorDetail,
  problem,
  pad,
  nowStamp,
  tmpFileStamp,
  sleep,
  computeHash,
  hashFromPrefix,
  pngHashFromItem,
  getHostname,
  parseTags,
  renderTemplate,
  shortDate,
  shortTime,
}
