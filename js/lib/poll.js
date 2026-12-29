/*
 * lib/poll.js — 剪贴板轮询状态机：setTimeout 链 + 自锁 + adaptive + 重试 ticker
 *
 * adaptive polling（M5）：同 hash 持续 3 轮后切 idle 模式，
 * 间隔放慢到 max(用户设置, 5s)；hash 变化或图片消失立即回 normal。
 *
 * 文件和位图同时存在时按本机剪贴板规则分流。有变更通知时仍复用同一条轮询链。
 */

const platform = require('./platform')

const {
  ALLOW_DEDUP_WINDOW_MS,
  POLL_RETRY_MS,
  POLL_ERROR_THRESHOLD,
  ADAPTIVE_IDLE_INTERVAL_MS,
  ADAPTIVE_IDLE_THRESHOLD,
  ERROR_CODES,
} = require('./constants')
const { computeHash, trace, errorDetail } = require('./utils')
const {
  state,
  scheduleRender,
  setRuntimeStatus,
  loadStats,
} = require('./state')
const { acquireLease } = require('./instance')
const {
  probeImageFormat,
  probeAnyFormat,
  readFileBatch,
  readChangeCount,
  isImagePath,
  TEXT_FORMAT_CANDIDATES,
} = require('./clipboard')
const {
  importImage,
  importFileBatch,
  fileBatchKey,
  detectImageSource,
  getImageDimensions,
} = require('./import')
const { getActiveFolderIds } = require('./config')
const { backfillFolders } = require('./folders')
const { assertCurrentLibrary, checkLibrary, problem } = require('./library')

let generation = 0
let pollTimer = null
let pollInFlight = null
let monitoring = false
let inputRevision = 0

// 支持原生变更通知的平台可提前唤醒。其余平台不会创建助手或额外的计时器。
const monitor = platform().createMonitor?.({
  read: readClipboard,
  idle: bumpIdleStreak,
  resetIdle: resetIdleStreak,
  wake(epoch, delay) {
    if (!active(epoch) || !monitoring || state.retryAt) return false
    if (pollTimer !== null) clearTimeout(pollTimer)
    pollTimer = null
    if (!pollInFlight) schedulePoll(epoch, delay)
    return true
  },
  lost(lease) {
    inputRevision++
    state.needsBaseline = true
    showLeaseError(lease)
  },
})

// 扩大监听范围时，把当前内容当作起点，避免刚打开选项就导入之前复制的文件。
async function refreshInputBaseline() {
  if (!monitoring || state.runtimeStatus !== 'running') return
  const revision = ++inputRevision
  const epoch = generation
  state.needsBaseline = true
  if (pollInFlight) await pollInFlight
  if (active(epoch) && revision === inputRevision && state.needsBaseline) await runPoll()
}

function pendingPoll() {
  return pollInFlight
}

function decideClipboardHash({ hash, lastHash, lastImportAt, strategy, now }) {
  if (hash !== lastHash) return { sameHash: false, shouldImport: true }
  if (strategy === 'skip') return { sameHash: true, shouldImport: false }
  const currentTime = typeof now === 'number' ? now : Date.now()
  return {
    sameHash: true,
    shouldImport: currentTime - Number(lastImportAt || 0) >= ALLOW_DEDUP_WINDOW_MS,
  }
}

// ─── 重试 ticker（UI 倒计时刷新）───
let retryTicker = null
function startRetryTicker() {
  stopRetryTicker()
  scheduleRender()
  retryTicker = setInterval(() => {
    if (!state.retryAt || Date.now() >= state.retryAt) stopRetryTicker()
    scheduleRender()
  }, 1000)
}
function stopRetryTicker() {
  if (retryTicker) {
    clearInterval(retryTicker)
    retryTicker = null
  }
}

// ─── adaptive polling helpers ───
function bumpIdleStreak() {
  state.sameHashStreak += 1
  if (state.sameHashStreak >= ADAPTIVE_IDLE_THRESHOLD && state.adaptiveMode !== 'idle') {
    state.adaptiveMode = 'idle'
    eagle.log.info(`[clipboard-watcher] adaptive → idle (interval ${getEffectiveIntervalMs()}ms)`)
  }
}
function resetIdleStreak() {
  if (state.sameHashStreak !== 0 || state.adaptiveMode !== 'normal') {
    state.sameHashStreak = 0
    state.adaptiveMode = 'normal'
    eagle.log.info('[clipboard-watcher] adaptive → normal')
  }
}

function getEffectiveIntervalMs() {
  const base = state.config.intervalMs
  if (monitor && !monitor.sample) return base
  if (state.adaptiveMode === 'idle') return Math.max(base, ADAPTIVE_IDLE_INTERVAL_MS)
  return base
}

function markPollHealthy() {
  state.pollErrorCount = 0
  if (state.runtimeStatus !== 'running') {
    setRuntimeStatus('running')
    scheduleRender()
  }
}

function showLeaseError(lease) {
  state.instanceConflict = lease.conflict
  const code = lease.conflict ? ERROR_CODES.INSTANCE_CONFLICT : ERROR_CODES.INSTANCE_UNAVAILABLE
  if (state.lastError !== code) {
    setRuntimeStatus('error', code)
    scheduleRender()
  }
}

async function handleFileUrlClipboard(current, baseline, sample) {
  state.largeClipboard = false
  state.observedHash = null
  state.observedChange = null
  if (!state.config.importMultipleFiles) {
    state.lastFileBatchKey = null
    return
  }
  const { paths, changeCount } = await readFileBatch()
  if (!current() || !state.config.importMultipleFiles) return
  // 等待短时系统命令时剪贴板可能变化，新的事件交给下一轮。
  if (sample && sample !== monitor?.sample) return
  if (sample && !paths.length) return false
  const imagePaths = paths.filter(isImagePath)
  trace?.('files', { count: imagePaths.length, baseline })
  const batchKey = fileBatchKey(imagePaths, sample?.seq ?? changeCount)
  if (baseline || !batchKey || batchKey === state.lastFileBatchKey) {
    state.lastFileBatchKey = batchKey
    bumpIdleStreak()
    return
  }
  resetIdleStreak()
  const folderId = state.config.folderId
  const valid = () => current() && state.config.importMultipleFiles
  // 中途停用或宿主结果不明时，也不得重放已经提交过的批次。
  state.lastFileBatchKey = batchKey
  const { added, skipped, failed } = await importFileBatch(imagePaths, folderId, valid)
  if (!valid()) return
  eagle.log.info(`[clipboard-watcher] file batch: added=${added} skipped=${skipped} failed=${failed}`)
}

async function handleImage(img, baseline, change, current) {
  state.lastFileBatchKey = null
  const buffer = img.toPNG()
  const hash = computeHash(buffer)
  trace?.('png', { valid: !!hash && buffer.length > 0 })
  if (!hash || !buffer.length) return false

  const source = detectImageSource()
  state.lastScreenshotAt = 0
  const folderId = state.config.folderId
  const strategy = state.config.duplicateStrategy
  // 启用时只记住已有内容。允许重复也必须观察到新动作，静置不定时重写。
  const same = hash === state.observedHash && state.observedChange === null
  // 大图反复解码和编码开销高。下一轮先记下变更序号，以后静置时跳过解码。
  state.largeClipboard = buffer.length >= 4 * 1024 * 1024
  if (!state.largeClipboard && typeof img.getSize === 'function') {
    try {
      const { width, height } = img.getSize()
      state.largeClipboard = width * height >= 4000000
    } catch {}
  }
  state.observedChange = strategy === 'allow' || state.largeClipboard ? change : null
  trace?.('dedup', () => ({ same, baseline, known: !!state.hashSetByFolder.get(folderId)?.has(hash) }))
  if (!baseline && same && source !== 'screenshot') {
    bumpIdleStreak()
    return
  }
  if (baseline) {
    state.observedHash = hash
    return
  }
  resetIdleStreak()
  const previous = strategy === 'allow' && state.lastClipboardFolderId === folderId
    ? state.lastClipboardHash : null
  const decision = decideClipboardHash({
    hash, lastHash: previous, lastImportAt: state.lastClipboardAt, strategy,
  })
  if (!decision.shouldImport || (strategy === 'skip' && state.hashSetByFolder.get(folderId)?.has(hash))) {
    state.observedHash = hash
    return
  }
  const dims = getImageDimensions(img)
  await importImage(buffer, hash, folderId, { source, dims, current })
}

async function readClipboard(current, baseline = false, sample = null) {
  const { preferImage, fileFormats, additionalFileFormats } = platform()
  const probe = probeImageFormat()
  if (!probe.available && (!preferImage || typeof eagle.clipboard?.readImage !== 'function')) {
    throw new Error('eagle.clipboard.has is unavailable')
  }

  // 文件复制附带的预览图不能当作原件保存。
  const hasFileUrl = sample ? sample.files : probeAnyFormat(fileFormats) ||
    !!(additionalFileFormats && state.config.importMultipleFiles && probeAnyFormat(additionalFileFormats))
  trace?.('formats', { image: !!probe.format, files: hasFileUrl, baseline })
  if (hasFileUrl && !preferImage) return handleFileUrlClipboard(current, baseline)
  if (probe.format || preferImage) {
    if (!state.config.importMixedContent && (sample?.text || probeAnyFormat(TEXT_FORMAT_CANDIDATES))) {
      if (preferImage && hasFileUrl) return handleFileUrlClipboard(current, baseline, sample)
      state.largeClipboard = false
      state.lastFileBatchKey = null
      state.observedHash = null
      state.observedChange = null
      bumpIdleStreak()
      return
    }
    let change = sample?.seq ?? null
    if (!preferImage && (baseline || state.largeClipboard || state.observedChange !== null ||
        state.config.duplicateStrategy === 'allow')) {
      // 截图完成时刚检查过序号。首轮直接复用，避免为同一张图重复调用系统命令。
      change = state.lastScreenshotAt && !baseline && state.observedChange !== null
        ? state.observedChange : await readChangeCount()
      if (!current()) return
      if (baseline && change !== null) {
        state.largeClipboard = false
        state.observedChange = change
        state.observedHash = state.lastFileBatchKey = null
        state.lastScreenshotAt = 0
        return
      }
      if (state.observedChange !== null) {
        if (change === null) throw new Error('Clipboard change count unavailable')
        if (change === state.observedChange && !state.lastScreenshotAt) {
          bumpIdleStreak()
          return
        }
      }
      // 等待系统返回序号期间复制的文件可能带有预览图标，留给下一轮重新分类。
      if (probeAnyFormat(fileFormats)) return
    }
    const img = eagle.clipboard.readImage()
    const usable = img && typeof img.isEmpty === 'function' && !img.isEmpty()
    trace?.('image', () => ({ object: !!img, async: typeof img?.then === 'function', hasEmpty: typeof img?.isEmpty === 'function', usable: !!usable }))
    if (usable) return handleImage(img, baseline, change, current)
  }
  if (hasFileUrl) return handleFileUrlClipboard(current, baseline, sample)
  if (sample?.image) return false
  state.largeClipboard = false
  state.lastFileBatchKey = null
  state.observedHash = null
  state.observedChange = null
  state.lastScreenshotAt = 0
  resetIdleStreak()
}

function active(epoch) {
  return epoch === generation && state.config?.enabled && !state.config.needsFolderConfirmation && !!state.config.folderId
}

async function startPolling() {
  stopPolling()
  const epoch = generation
  if (!active(epoch)) return
  monitoring = true
  state.sameHashStreak = 0
  state.adaptiveMode = 'normal'
  if (state.needsBaseline && state.runtimeStatus !== 'error') {
    await runPoll()
    schedulePoll(epoch, getEffectiveIntervalMs())
  } else {
    schedulePoll(epoch, 0)
  }
}

function stopPolling() {
  monitoring = false
  generation++
  monitor?.stop()
  if (pollTimer !== null) clearTimeout(pollTimer)
  pollTimer = null
  stopRetryTicker()
  state.retryAt = 0
  state.pollErrorCount = 0
}

// 普通轮询与出错退避共用一个计时器。旧回调即使晚返回，也不能复活旧链。
function schedulePoll(epoch, delay) {
  if (!active(epoch) || pollTimer !== null) return
  const timer = setTimeout(async () => {
    if (!active(epoch) || timer !== pollTimer) return
    pollTimer = null
    if (state.retryAt) {
      stopRetryTicker()
      state.retryAt = 0
      state.pollErrorCount = 0
    }
    await runPoll()
    if (!active(epoch)) return
    const next = state.retryAt ? Math.max(0, state.retryAt - Date.now()) : getEffectiveIntervalMs()
    schedulePoll(epoch, next)
  }, delay)
  pollTimer = timer
}

async function runPoll() {
  const epoch = generation
  const revision = inputRevision
  const current = () => active(epoch) && revision === inputRevision
  if (pollInFlight || !current() || state.retryAt > Date.now()) return
  let done
  pollInFlight = new Promise(resolve => { done = resolve })
  monitor?.begin()
  try {
    assertCurrentLibrary()
    const lease = acquireLease()
    trace?.('tick', () => ({ owned: lease.owned, conflict: !!lease.conflict, baseline: state.needsBaseline, delay: getEffectiveIntervalMs() }))
    if (!lease.owned) {
      if (monitor?.active) return monitor.onLeaseLoss(lease)
      if (lease.conflict || lease.unavailable) showLeaseError(lease)
      return
    }
    if (state.instanceConflict || state.lastError === ERROR_CODES.INSTANCE_CONFLICT ||
        state.lastError === ERROR_CODES.INSTANCE_UNAVAILABLE) {
      // 之前未获租约的实例不回填。接管后必须重新确认当前库与保存位置。
      await checkLibrary(getActiveFolderIds())
      if (!current()) return
      if (!await backfillFolders(getActiveFolderIds(), { force: true, current })) {
        throw problem(ERROR_CODES.BACKFILL_FAILED)
      }
      if (!current()) return
      state.instanceConflict = null
      loadStats()
      state.needsBaseline = true
    }
    if (state.capturing) return
    if (monitor && monitoring) await monitor.poll(epoch, current)
    else await readClipboard(current, state.needsBaseline)
    if (current()) {
      state.needsBaseline = false
      markPollHealthy()
    }
  } catch (err) {
    if (!current()) return
    const code = err.watcherCode || ERROR_CODES.POLL_FAILED
    trace?.('error', { poll: code === ERROR_CODES.POLL_FAILED })
    eagle.log.error(`[clipboard-watcher] ${code}: ${errorDetail(err)}`)
    setRuntimeStatus('error', code)
    if (code === ERROR_CODES.POLL_FAILED) {
      if (++state.pollErrorCount >= POLL_ERROR_THRESHOLD) {
        state.retryAt = Date.now() + POLL_RETRY_MS
        startRetryTicker()
      }
    } else if (code === ERROR_CODES.INSTANCE_CONFLICT || code === ERROR_CODES.INSTANCE_UNAVAILABLE) {
      // 提交前的最后一次复核也可能失去租约。停止信号，保留轮询用于重新接管。
      monitor?.onLeaseLoss({ conflict: state.instanceConflict })
    } else {
      // 库不兼容、路径无效或写入结果不明时，不把同一图片当作可重试的剪贴板读取错误。
      stopPolling()
    }
    scheduleRender()
  } finally {
    pollInFlight = null
    done()
    if (monitor?.nextDelay != null && active(epoch) && !state.retryAt) schedulePoll(epoch, monitor.nextDelay)
  }
}

module.exports = {
  startPolling, stopPolling, runPoll, pendingPoll, refreshInputBaseline, showLeaseError, getEffectiveIntervalMs,
  bumpIdleStreak, resetIdleStreak, decideClipboardHash,
  onLeaseLoss: monitor?.onLeaseLoss,
}
