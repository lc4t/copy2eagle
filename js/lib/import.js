/*
 * lib/import.js — 导入管道：tmp 文件 + eagle.item.addFromPath
 *
 * 命名规则（M4 / #5）：
 *   - 截图按钮触发后 5s 内：Screenshot {WxH} {timestamp}
 *   - 其他剪贴板：Clipboard {WxH} {timestamp}
 *   - 多文件：源文件名（去扩展名）
 */

const os = require('os')
const fs = require('fs')
const path = require('path')

const {
  TMP_DIR_NAME,
  SCREENSHOT_NAME_WINDOW_MS,
  LIBRARY_CHECK_MS,
  ERROR_CODES,
} = require('./constants')
const {
  trace,
  errorDetail,
  nowStamp,
  tmpFileStamp,
  parseTags,
  getHostname,
  renderTemplate,
  shortDate,
  shortTime,
} = require('./utils')
const {
  state,
  watchHost,
  readHost,
  scheduleRender,
  setLastError,
  pushRecentImport,
  incrementToday,
  rolloverTodayIfNeeded,
} = require('./state')
const { maybeNotify, maybeNotifyError } = require('./notification')
const { readFileHash } = require('./files')
const { alreadySaved } = require('./folders')
const { problem, libraryPath, checkLibrary, assertCurrentLibrary } = require('./library')
const { acquireLease } = require('./instance')
const { t } = require('./i18n')
const { isImagePath } = require('./clipboard')

function detectImageSource() {
  if (state.lastScreenshotAt && Date.now() - state.lastScreenshotAt < SCREENSHOT_NAME_WINDOW_MS) {
    return 'screenshot'
  }
  return 'clipboard'
}

function getImageDimensions(img) {
  try {
    if (img && typeof img.getSize === 'function') {
      const s = img.getSize()
      if (s && s.width && s.height) return `${s.width}x${s.height}`
    }
  } catch {}
  return ''
}

/**
 * 构造单图 / 截图导入的 item 名（v1.5：可自定义模板，F13）。
 * - 模板取自 state.config.nameTemplate（normalize 保证非空）
 * - 渲染失败 / 空 → 回退到默认行为
 * - 多文件批量路径**不走此函数**，仍用源文件 basename
 */
function buildItemName(source, dims, ts) {
  const sourceLabel = source === 'screenshot' ? 'Screenshot' : 'Clipboard'
  const ctx = buildNameContext({ source: sourceLabel, dims, ts, nextImport: true })
  const tpl = (state.config && state.config.nameTemplate) || '{source} {dims} {timestamp}'
  const rendered = renderTemplate(tpl, ctx)
  if (rendered) return rendered
  // 兜底：所有 token 都空时回到默认拼法
  return [sourceLabel, dims, nowStamp(ts)].filter(Boolean).join(' ')
}

function buildNameContext({ source, dims, ts, name, nextImport }) {
  const t = ts || new Date()
  const offset = nextImport ? 1 : 0
  return {
    source: source || '',
    dims: dims || '',
    timestamp: nowStamp(t),
    date: shortDate(t),
    time: shortTime(t),
    hostname: getHostname(),
    count: state.todayCount + offset,
    lifetime: state.lifetimeCount + offset,
    name: name || '',
  }
}

function buildAnnotation(source, dims) {
  const parts = [`Source: ${source === 'screenshot' ? 'Screenshot (button)' : 'Clipboard'}`]
  if (dims) parts.push(`Size: ${dims}`)
  parts.push(`Imported by 剪贴板图片留存 @ ${getHostname()}`)
  return parts.join('\n')
}

async function cleanupTmp(file) {
  try {
    await fs.promises.unlink(file)
  } catch (err) {
    if (err.code !== 'ENOENT') eagle.log.warn(`[clipboard-watcher] cleanup failed: ${errorDetail(err)}`)
  }
}

// 已进入宿主的导入不能取消。只在收到有效 ID 后计数，等待期间绝不重新提交。
async function submit(file, folderId, name, annotation, current) {
  if (!current()) return null
  assertCurrentLibrary()
  const submittedLibrary = libraryPath()
  const lease = acquireLease()
  if (!lease.owned) {
    state.instanceConflict = lease.conflict
    throw problem(lease.conflict ? ERROR_CODES.INSTANCE_CONFLICT : ERROR_CODES.INSTANCE_UNAVAILABLE)
  }
  const options = { name, folders: [folderId], tags: parseTags(state.config.tags), annotation }
  let id
  try {
    trace?.('submit')
    id = await watchHost(() => eagle.item.addFromPath(file, options))
    trace?.('receipt', { valid: typeof id === 'string' && !!id.trim() })
  } catch (err) {
    eagle.log.error(`[clipboard-watcher] addFromPath failed: ${errorDetail(err)}`)
    throw problem(ERROR_CODES.IMPORT_FAILED)
  }
  if (typeof id !== 'string' || !id.trim()) throw problem(ERROR_CODES.IMPORT_FAILED)
  if (submittedLibrary !== libraryPath() ||
      (state.libraryPath && state.libraryPath !== submittedLibrary)) {
    throw problem(ERROR_CODES.LIBRARY_CHANGED)
  }
  return id
}

function recordImport(folderId, hash, entry) {
  if (!state.hashSetByFolder.has(folderId)) state.hashSetByFolder.set(folderId, new Set())
  state.hashSetByFolder.get(folderId).add(hash)
  incrementToday()
  pushRecentImport({ ...entry, folderLabel: state.folderIndex.get(folderId) || folderId })
}

async function importImage(buffer, hash, folderId, options = {}) {
  const { source = detectImageSource(), dims = '', current = () => true } = options
  const ts = new Date()
  const tmpRoot = path.join(os.tmpdir(), TMP_DIR_NAME)
  const suffix = Math.random().toString(36).slice(2)
  const tmpPath = path.join(tmpRoot, `${source}-${tmpFileStamp(ts)}-${suffix}.png`)
  await checkLibrary(folderId)
  const checkedAt = Date.now()
  if (!current()) return false
  try {
    await fs.promises.mkdir(tmpRoot, { recursive: true, mode: 0o700 })
    if (!current()) return false
    await fs.promises.writeFile(tmpPath, buffer, { flag: 'wx', mode: 0o600 })
  } catch (err) {
    if (err.code !== 'EEXIST') await cleanupTmp(tmpPath)
    if (current()) maybeNotifyError(t('notify.tmp_failed'))
    err.watcherCode = ERROR_CODES.TMP_WRITE_FAILED
    throw err
  }
  try {
    rolloverTodayIfNeeded()
    if (current() && Date.now() - checkedAt >= LIBRARY_CHECK_MS) await checkLibrary(folderId)
    const name = buildItemName(source, dims, ts)
    const itemId = await submit(tmpPath, folderId, name, buildAnnotation(source, dims), current)
    if (!itemId) return false
    recordImport(folderId, hash, { name, importedAt: nowStamp(ts), source, dims, itemId })
    state.observedHash = state.lastClipboardHash = hash
    state.lastClipboardFolderId = folderId
    state.lastClipboardAt = Date.now()
    if (current()) maybeNotify(state.folderIndex.get(folderId) || folderId)
    scheduleRender()
    return true
  } catch (err) {
    if (current() && err.watcherCode === ERROR_CODES.IMPORT_FAILED) maybeNotifyError(t('notify.import_failed'))
    throw err
  } finally {
    await cleanupTmp(tmpPath)
  }
}

function fileBatchKey(paths, changeCount) {
  // 不在每轮轮询中 stat 云盘文件。剪贴板切换到其他类型时清掉本批次。
  return paths.length ? JSON.stringify([changeCount, paths]) : null
}

async function importFileBatch(paths, folderId, current = () => true) {
  let added = 0
  let skipped = 0
  let failed = 0
  let checkedAt = null
  for (const file of paths) {
    if (!current()) break
    let fingerprint
    try {
      fingerprint = await readHost(() => readFileHash(file))
      if (!current()) break
      if (state.config.duplicateStrategy === 'skip' &&
          await alreadySaved(folderId, fingerprint.hash, fingerprint.size, current)) {
        skipped++
        continue
      }
    } catch (err) {
      if (err.watcherCode === ERROR_CODES.LIBRARY_CHANGED) throw err
      failed++
      eagle.log.warn(`[clipboard-watcher] skipped unreadable file: ${errorDetail(err, err.code || err.watcherCode || 'unavailable')}`)
      // 同步服务卡在一次读取时停止本批，避免其余文件排队挤占工作线程。
      if (err.code === 'ETIMEDOUT') {
        failed = paths.length - added - skipped
        break
      }
      continue
    }
    if (!current()) break
    // 同一批次短时间复用检查，避免 50 次连续读取库信息。
    if (checkedAt === null || Date.now() - checkedAt >= LIBRARY_CHECK_MS) {
      await checkLibrary(folderId)
      checkedAt = Date.now()
    }
    const name = path.basename(file, path.extname(file))
    const annotation = `Source: Multi-file clipboard\nFrom: ${file}\nImported by 剪贴板图片留存 @ ${getHostname()}`
    const itemId = await submit(file, folderId, name, annotation, current)
    if (!itemId) break
    recordImport(folderId, fingerprint.hash, { name, importedAt: nowStamp(), source: 'files', dims: '', itemId })
    added++
  }
  if (current()) {
    if (failed) {
      setLastError(ERROR_CODES.FILE_UNAVAILABLE)
      maybeNotifyError(t('notify.multi_failed', null, failed))
    } else {
      if (state.lastError === ERROR_CODES.FILE_UNAVAILABLE) setLastError(null)
      if (added > 0) maybeNotify(state.folderIndex.get(folderId) || folderId, added)
    }
    scheduleRender()
  }
  return { added, skipped, failed }
}

async function openItem(itemId) {
  if (!itemId || typeof eagle.item.open !== 'function') return false
  try {
    await eagle.item.open(itemId)
    return true
  } catch (err) {
    eagle.log.warn(`[clipboard-watcher] open item failed: ${errorDetail(err, err?.message || err)}`)
    return false
  }
}

module.exports = {
  importImage,
  importFileBatch,
  detectImageSource,
  getImageDimensions,
  buildItemName,
  buildNameContext,
  buildAnnotation,
  fileBatchKey,
  isImagePath,
  openItem,
}
