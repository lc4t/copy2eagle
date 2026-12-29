/*
 * lib/library.js — 仅通过 Eagle 读取当前资源库，绝不改动库的版本字段。
 */
const { ERROR_CODES } = require('./constants')
const { state, readHost } = require('./state')
const { problem, trace } = require('./utils')
const platform = require('./platform')
const path = require('path')

function libraryPath(value = eagle.library?.path) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) return null
  return path.normalize(value).replace(/[\\/]+$/, '')
}

function assertCurrentLibrary() {
  if (state.libraryPath && libraryPath() !== state.libraryPath) {
    throw problem(ERROR_CODES.LIBRARY_CHANGED)
  }
}

// Eagle 的库版本是应用版本，不是插件版本或应用的构建号。
function compareVersions(a, b) {
  const parse = value => {
    const text = String(value || '').trim()
    if (!/^v?\d+(?:\.\d+){0,3}$/.test(text)) throw problem(ERROR_CODES.LIBRARY_UNAVAILABLE)
    const parts = text.replace(/^v/, '').split('.').map(Number)
    if (!parts.every(Number.isSafeInteger)) throw problem(ERROR_CODES.LIBRARY_UNAVAILABLE)
    return parts
  }
  const left = parse(a)
  const right = parse(b)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] || 0) - (right[i] || 0)
    if (diff) return Math.sign(diff)
  }
  return 0
}

function hasFolder(folders, id) {
  return Array.isArray(folders) && folders.some(folder => folder && !folder.isDeleted &&
    (folder.id === id || hasFolder(folder.children, id)))
}

// 只在准备启动监听和真正提交时调用。不要在空闲轮询、重复图片或打开面板时读库。
let pending = null
async function checkLibrary(folderId) {
  assertCurrentLibrary()
  const expected = libraryPath()
  if (!expected || !eagle.library || typeof eagle.library.info !== 'function') {
    throw problem(ERROR_CODES.LIBRARY_UNAVAILABLE)
  }
  if (!pending || pending.path !== expected) {
    const request = { path: expected }
    request.promise = readHost(async () => {
      // Build 5 的 info() 内部同步读取 metadata.json。先独立检查云盘占位符，
      // 避免同步读取已经开始后 JS 计时器也无法执行。内容仍只交给 Eagle 读取。
      const status = platform().checkMetadata?.(expected)
      if (status) {
        await status
        if (expected !== libraryPath()) throw problem(ERROR_CODES.LIBRARY_CHANGED)
      }
      return eagle.library.info()
    }).finally(() => {
      if (pending === request) pending = null
    })
    pending = request
  }
  let info
  try {
    info = await pending.promise
  } catch (err) {
    if (err?.watcherCode === ERROR_CODES.LIBRARY_CHANGED) throw err
    throw problem(ERROR_CODES.LIBRARY_UNAVAILABLE)
  }
  if (expected !== libraryPath() || (info?.path && libraryPath(info.path) !== expected)) {
    throw problem(ERROR_CODES.LIBRARY_CHANGED)
  }
  trace?.('library', { folders: info?.folders?.length, version: !!info?.applicationVersion })
  if (!info || !Array.isArray(info.folders)) throw problem(ERROR_CODES.LIBRARY_UNAVAILABLE)
  if (compareVersions(eagle.app?.version, info.applicationVersion) < 0) {
    throw problem(ERROR_CODES.LIBRARY_NEWER)
  }
  const targets = Array.isArray(folderId) ? folderId : [folderId]
  if (targets.some(id => !id || !hasFolder(info.folders, id))) throw problem(ERROR_CODES.FOLDER_MISSING)
}

module.exports = { libraryPath, checkLibrary, compareVersions, assertCurrentLibrary, problem }
