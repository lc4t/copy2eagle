/*
 * lib/config.js — schema / defaults / 持久化（localStorage，K7 / ADR-010）
 */

const {
  CONFIG_KEY,
  CONFIG_VERSION,
  ALLOWED_DUPLICATE_STRATEGIES,
  ERROR_CODES,
} = require('./constants')
const { getHostname, errorDetail } = require('./utils')
const { state, setLastError } = require('./state')

// v1.5：自定义命名模板（F13）默认值——还原 v1.4 行为
const DEFAULT_NAME_TEMPLATE = '{source} {dims} {timestamp}'

function defaultTags() {
  const host = getHostname()
  return host ? `clipboard-watcher,${host}` : 'clipboard-watcher'
}

function buildDefaults() {
  return {
    version: CONFIG_VERSION,
    enabled: false,
    folderId: null,
    needsFolderConfirmation: false,
    resumeOnConfirm: false,
    legacyFolders: null,
    intervalMs: 1000,
    tags: defaultTags(),
    notifyOnImport: true,
    duplicateStrategy: 'skip',
    importMixedContent: true,
    importMultipleFiles: false,
    nameTemplate: DEFAULT_NAME_TEMPLATE,
  }
}

function normalizeConfig(raw) {
  const defaults = buildDefaults()
  const merged = Object.assign({}, defaults, raw && typeof raw === 'object' ? raw : {})
  merged.version = CONFIG_VERSION
  if (typeof merged.enabled !== 'boolean') merged.enabled = false
  if (typeof merged.folderId !== 'string' || !merged.folderId) merged.folderId = null
  const interval = Number(merged.intervalMs)
  merged.intervalMs = Number.isFinite(interval) ? Math.min(5000, Math.max(500, interval)) : 1000
  if (typeof merged.tags !== 'string') merged.tags = defaults.tags
  if (typeof merged.notifyOnImport !== 'boolean') merged.notifyOnImport = true
  if (!ALLOWED_DUPLICATE_STRATEGIES.includes(merged.duplicateStrategy)) {
    merged.duplicateStrategy = 'skip'
  }
  if (typeof merged.importMixedContent !== 'boolean') merged.importMixedContent = true
  if (typeof merged.importMultipleFiles !== 'boolean') merged.importMultipleFiles = false
  migrateFolders(merged)
  // 模板：空 / 非 string → 用默认
  if (typeof merged.nameTemplate !== 'string' || !merged.nameTemplate.trim()) {
    merged.nameTemplate = DEFAULT_NAME_TEMPLATE
  }
  return merged
}

const previousKeys = ['folderIdScreenshot', 'folderIdClipboard', 'folderIdFiles']

function legacyFolderIds(config) {
  const ids = [config.folderId, ...previousKeys.map(key => config[key])]
  return [...new Set(ids.filter(id => typeof id === 'string' && id))]
}

// v2 → v3。读配置不回写磁盘，下次保存时一起归档旧值。归档不参与导入或去重。
function migrateFolders(config) {
  const legacy = { folderId: config.folderId }
  let hasPrevious = false
  for (const key of previousKeys) {
    const value = config[key]
    if (typeof value === 'string' && value) {
      legacy[key] = value
      hasPrevious = true
    }
    delete config[key]
  }
  if (hasPrevious) {
    config.legacyFolders = legacy
    if (legacyFolderIds(legacy).some(id => id !== config.folderId)) {
      config.needsFolderConfirmation = true
      config.resumeOnConfirm = config.enabled
    }
  }
  config.needsFolderConfirmation = config.needsFolderConfirmation === true
  config.resumeOnConfirm = config.needsFolderConfirmation && config.resumeOnConfirm === true
  if (config.needsFolderConfirmation) config.enabled = false
}

function getActiveFolderIds(config = state.config) {
  return config?.folderId && !config.needsFolderConfirmation ? [config.folderId] : []
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY)
    state.config = normalizeConfig(raw ? JSON.parse(raw) : {})
  } catch (err) {
    eagle.log.warn(`[clipboard-watcher] load config failed: ${errorDetail(err, err?.message || err)}`)
    state.config = buildDefaults()
    setLastError(ERROR_CODES.CONFIG_LOAD_FAILED)
  }
  return state.config
}

function saveConfig(patch) {
  const next = normalizeConfig(Object.assign({}, state.config || buildDefaults(), patch))
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(next))
    state.config = next
    if (state.lastError === ERROR_CODES.CONFIG_SAVE_FAILED) setLastError(null)
  } catch (err) {
    eagle.log.error(`[clipboard-watcher] save config failed: ${errorDetail(err, err?.message || err)}`)
    setLastError(ERROR_CODES.CONFIG_SAVE_FAILED)
    throw err
  }
  return state.config
}

module.exports = {
  buildDefaults,
  normalizeConfig,
  loadConfig,
  saveConfig,
  defaultTags,
  legacyFolderIds,
  getActiveFolderIds,
  DEFAULT_NAME_TEMPLATE,
}
