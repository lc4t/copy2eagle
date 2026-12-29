/* plugin.js — Eagle 生命周期、监听切换与面板接口。 */
const os = require('os')
const platform = require('./lib/platform')
const { ERROR_CODES, BACKFILL_FRESH_MS } = require('./lib/constants')
const { state, setRenderer, scheduleRender, rolloverTodayIfNeeded, setRuntimeStatus, setLastError, clearLastError, loadStats } = require('./lib/state')
const { buildDefaults, loadConfig, saveConfig, getActiveFolderIds, DEFAULT_NAME_TEMPLATE } = require('./lib/config')
const { detectLocale, setLocale } = require('./lib/i18n')
const { refreshTheme, isDarkTheme, bindThemeListener } = require('./lib/theme')
const { refreshFolders, backfillFolders, pruneFolderIndexes } = require('./lib/folders')
const { startPolling, stopPolling, getEffectiveIntervalMs, pendingPoll, refreshInputBaseline, showLeaseError, runPoll, onLeaseLoss } = require('./lib/poll')
const { openItem, buildNameContext } = require('./lib/import')
const { renderTemplate, trace, errorDetail } = require('./lib/utils')
const {
  initInstance,
  acquireLease,
  releaseLease,
  startLeaseMaintenance,
  stopLeaseMaintenance,
  PLUGIN_VERSION,
} = require('./lib/instance')
const { triggerScreenshot, cancelScreenshot } = require('./lib/screenshot')

const { libraryPath, checkLibrary } = require('./lib/library')

let pollingTransitionId = 0

function beginPollingTransition() {
  pollingTransitionId += 1
  stopPolling()
  return pollingTransitionId
}

function canResumePolling(transitionId) {
  return (
    transitionId === pollingTransitionId &&
    state.config.enabled &&
    !state.config.needsFolderConfirmation &&
    state.config.folderId
  )
}

// 启动、手动刷新和更换文件夹共用一条准备路径。过期操作不得发布索引或启动第二条轮询。
async function prepareWatcher({ force = true, verify = true } = {}) {
  const id = beginPollingTransition()
  const current = () => canResumePolling(id)
  if (!current()) return false
  const active = getActiveFolderIds()
  const lease = startLeaseMaintenance(onLeaseLoss)
  if (lease.conflict || lease.unavailable) {
    showLeaseError(lease)
    startPolling()
    return false
  }
  const previous = pendingPoll()
  if (previous) await previous
  if (!current()) return false
  pruneFolderIndexes(active)
  try {
    if (verify) await checkLibrary(active)
    if (!current()) return false
    const owner = acquireLease()
    if (!owner.owned) {
      showLeaseError(owner)
      startPolling()
      return false
    }
    state.instanceConflict = null
    if (force) for (const folderId of active) state.lastBackfillAt.delete(folderId)
    const ready = await backfillFolders(active, { force, current })
    if (!current()) return false
    if (!ready) {
      setRuntimeStatus('error', ERROR_CODES.BACKFILL_FAILED)
      return false
    }
    clearLastError()
    setRuntimeStatus(state.needsBaseline ? 'idle' : 'running')
    await startPolling()
    trace?.('ready', { running: state.runtimeStatus === 'running', active: !!current() })
    return current() && state.runtimeStatus === 'running'
  } catch (err) {
    if (current()) {
      eagle.log.error(`[clipboard-watcher] cannot start: ${errorDetail(err)}`)
      setRuntimeStatus('error', err.watcherCode || ERROR_CODES.LIBRARY_UNAVAILABLE)
    }
    return false
  } finally {
    if (current()) scheduleRender()
  }
}

async function enableWatcher() {
  trace?.('enable')
  if (state.config.needsFolderConfirmation) return false
  if (!state.config.folderId) {
    setRuntimeStatus('error', ERROR_CODES.NO_FOLDER_SELECTED)
    scheduleRender()
    return false
  }
  saveConfig({ enabled: true })
  state.libraryPath = libraryPath()
  state.needsBaseline = true
  return prepareWatcher()
}

function stopWatcher() {
  trace?.('stop')
  const id = beginPollingTransition()
  cancelScreenshot()
  const release = () => {
    if (id !== pollingTransitionId) return
    stopLeaseMaintenance()
    releaseLease()
  }
  // 退出或停用不能撤销 Eagle 已接收的写入。响应到达后再允许其他实例接管。
  const inFlight = pendingPoll()
  if (inFlight) inFlight.then(release)
  else release()
  state.lastScreenshotAt = 0
  state.instanceConflict = null
  clearLastError()
  setRuntimeStatus('idle')
}

function disableWatcher() {
  stopWatcher()
  try {
    saveConfig({ enabled: false })
  } catch (err) {
    // 保存失败时仍尊重本次停用，不能继续读剪贴板。
    state.config.enabled = false
    throw err
  } finally {
    scheduleRender()
  }
}

async function selectFolder(folderId) {
  const next = folderId || null
  saveConfig(next ? { folderId: next } : { folderId: null, enabled: false })
  if (!next) stopWatcher()
  if (state.config.enabled) {
    state.needsBaseline = true
    return prepareWatcher()
  }
  if (next) clearLastError()
  scheduleRender()
}

function updateIntervalMs(intervalMs) {
  // 下一轮直接取最新间隔，不能通过调节滑块绕过暂停或重试倒计时。
  saveConfig({ intervalMs })
}

// 确认时重新比对用户看到的位置。持久化成功之前不启动监听，不读取剪贴板。
async function confirmFolder(folderId) {
  const config = state.config
  if (!config.needsFolderConfirmation || !folderId || folderId !== config.folderId ||
      !state.folderIndex.has(folderId) || !state.libraryPath || state.libraryPath !== libraryPath()) return false
  const resume = config.resumeOnConfirm
  saveConfig({ needsFolderConfirmation: false, enabled: resume })
  if (!resume) {
    clearLastError()
    scheduleRender()
    return true
  }
  state.needsBaseline = true
  return prepareWatcher()
}

async function refreshFolderIndex() {
  if (!state.config?.enabled || !state.config.folderId) return
  state.needsBaseline = true
  await prepareWatcher()
}

// ─── Snapshot for UI ───

function getSnapshot() {
  rolloverTodayIfNeeded()
  const retryRemainingMs = state.retryAt ? Math.max(0, state.retryAt - Date.now()) : 0
  return {
    config: state.config,
    folders: state.folders,
    folderLabel: state.config.folderId ? state.folderIndex.get(state.config.folderId) || null : null,
    todayCount: state.todayCount,
    lifetimeCount: state.lifetimeCount,
    lastImport: state.lastImport,
    recentImports: state.recentImports.slice(),
    lastError: state.lastError,
    runtimeStatus: state.runtimeStatus,
    theme: state.theme,
    isDark: isDarkTheme(),
    platform: os.platform(),
    captureSupported: !!platform().startCapture && platform().host === os.platform(),
    defaults: buildDefaults(),
    indexing:
      state.indexingFolderId
        ? { progress: state.indexingProgress, total: state.indexingTotal }
        : null,
    retryRemainingSec: retryRemainingMs > 0 ? Math.ceil(retryRemainingMs / 1000) : 0,
    adaptiveMode: state.adaptiveMode,
    effectiveIntervalMs: state.config ? getEffectiveIntervalMs() : 0,
    waiting: state.slowOperations > 0,
    capturing: state.capturing,
    instanceConflict: state.instanceConflict,
  }
}

// ─── 暴露给 ui.js ───

/**
 * UI 模板预览专用：用当前 state 算一个示例名。
 * 不带任何副作用——专门为「实时预览」服务。
 */
function previewNameTemplate(template) {
  const ctx = buildNameContext({
    source: 'Screenshot',
    dims: '1920x1080',
    ts: new Date(),
    nextImport: true,
  })
  return renderTemplate(template || DEFAULT_NAME_TEMPLATE, ctx)
}

// 启停、保存位置和迁移确认各有独立入口，普通偏好不能改写这些字段。
const preferenceKeys = new Set(['tags', 'notifyOnImport', 'duplicateStrategy',
  'importMixedContent', 'importMultipleFiles', 'nameTemplate'])

window.ClipboardWatcher = {
  // 用户操作
  enableWatcher,
  disableWatcher,
  selectFolder,
  updateIntervalMs,
  confirmFolder,
  triggerScreenshot() {
    if (state.config.needsFolderConfirmation) return false
    const id = pollingTransitionId
    const current = () => canResumePolling(id) && state.runtimeStatus === 'running'
    return triggerScreenshot(current, async () => {
      const previous = pendingPoll()
      if (previous) await previous
      if (current()) await runPoll()
    })
  },
  resetFolderIndex: refreshFolderIndex,
  openItem,
  // 配置
  saveConfig(patch) {
    if (Object.keys(patch).some(key => !preferenceKeys.has(key))) throw new Error('Invalid preference')
    const old = state.config
    const next = saveConfig(patch)
    if (old && (old.duplicateStrategy !== next.duplicateStrategy ||
        old.importMixedContent !== next.importMixedContent || old.importMultipleFiles !== next.importMultipleFiles)) {
      return refreshInputBaseline()
    }
    return next
  },
  buildDefaults,
  DEFAULT_NAME_TEMPLATE,
  previewNameTemplate,
  // 快照
  getSnapshot,
  // 内部访问（少数 UI 直接用）
  state,
}

// ─── Eagle 生命周期 ───
eagle.onPluginCreate(async plugin => {
  platform().traceCreation?.(plugin)
  eagle.log.info(`[clipboard-watcher] onPluginCreate (v${PLUGIN_VERSION})`)
  setLocale(detectLocale())
  setRenderer(() => window.ClipboardWatcherUI?.render())
  rolloverTodayIfNeeded()
  loadConfig()
  loadStats()
  initInstance()
  state.needsBaseline = state.config.enabled
  state.libraryPath = libraryPath()
  const id = pollingTransitionId
  await refreshTheme()
  await refreshFolders()
  if (id !== pollingTransitionId) return
  if (state.config.enabled && state.config.folderId) {
    await prepareWatcher()
  } else {
    if (state.config.enabled) saveConfig({ enabled: false })
    setRuntimeStatus('idle')
    scheduleRender()
  }
})

async function onLibraryChanged(value) {
  if (!state.config) return
  const next = libraryPath(value) || libraryPath()
  // Build 5 在首次加载完成时也发送 library-changed，此时创建回调可能已先运行。
  if (next && state.libraryPath === next) return
  if (!state.libraryPath && next) {
    state.libraryPath = next
    const id = beginPollingTransition()
    await refreshFolders()
    if (canResumePolling(id)) await prepareWatcher()
    else scheduleRender()
    return
  }
  stopWatcher()
  state.libraryPath = next
  state.lastClipboardHash = state.observedHash = state.observedChange = state.lastFileBatchKey = null
  state.lastClipboardFolderId = null
  state.lastScreenshotAt = state.lastClipboardAt = 0
  state.recentImports = []
  state.lastImport = null
  state.folders = []
  state.folderIndex.clear()
  pruneFolderIndexes([])
  try {
    if (state.config.enabled) saveConfig({ enabled: false })
    setLastError(ERROR_CODES.LIBRARY_CHANGED)
  } catch {
    state.config.enabled = false
  }
  scheduleRender()
  await refreshFolders()
  scheduleRender()
}

platform().bindDiagnostics?.()

eagle.onPluginShow(async () => {
  trace?.('show')
  setLocale(detectLocale())
  if (!state.config) return
  if (state.libraryPath !== libraryPath()) return onLibraryChanged()
  rolloverTodayIfNeeded()
  const id = pollingTransitionId
  await refreshTheme()
  await refreshFolders()
  scheduleRender()
  if (!canResumePolling(id) || state.runtimeStatus !== 'running' ||
      state.indexingFolderId || pendingPoll() || state.retryAt) return
  const due = getActiveFolderIds().filter(folderId =>
    Date.now() - (state.lastBackfillAt.get(folderId) || 0) >= BACKFILL_FRESH_MS)
  if (due.length) await prepareWatcher({ force: false, verify: false })
})

bindThemeListener(() => scheduleRender())
if (typeof eagle.onLibraryChanged === 'function') eagle.onLibraryChanged(onLibraryChanged)
if (typeof eagle.onPluginBeforeExit === 'function') eagle.onPluginBeforeExit(stopWatcher)
