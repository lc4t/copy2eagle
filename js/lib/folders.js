/*
 * lib/folders.js — 文件夹列表与按目标隔离的内存索引。回填不打开原图。
 */
const { BACKFILL_YIELD_EVERY, BACKFILL_FRESH_MS, ERROR_CODES } = require('./constants')
const { sleep, pngHashFromItem, errorDetail } = require('./utils')
const { state, scheduleRender, setLastError, clearLastError, readHost } = require('./state')
const { readFileHash } = require('./files')
const { problem, assertCurrentLibrary } = require('./library')

let backfillQueue = Promise.resolve()
let folderRequest = 0

function flattenFolders(folders, parentPath) {
  const list = []
  if (!Array.isArray(folders)) return list
  for (const f of folders) {
    if (!f || f.isDeleted || typeof f.id !== 'string') continue
    const label = parentPath ? `${parentPath} / ${f.name}` : f.name
    list.push({ id: f.id, label })
    if (Array.isArray(f.children) && f.children.length) {
      list.push(...flattenFolders(f.children, label))
    }
  }
  return list
}

async function refreshFolders() {
  const request = ++folderRequest
  try {
    const raw = await readHost(() => eagle.folder.getAll())
    if (request !== folderRequest) return
    if (!Array.isArray(raw)) throw problem(ERROR_CODES.FOLDER_FETCH_FAILED)
    state.folders = flattenFolders(raw, '')
    state.folderIndex = new Map(state.folders.map((f) => [f.id, f.label]))
    if (state.lastError === ERROR_CODES.FOLDER_FETCH_FAILED) clearLastError()
  } catch (err) {
    if (request !== folderRequest) return
    eagle.log.error(`[clipboard-watcher] refreshFolders failed: ${errorDetail(err)}`)
    state.folders = []
    state.folderIndex = new Map()
    setLastError(ERROR_CODES.FOLDER_FETCH_FAILED)
  }
  return state.folders
}

function pruneFolderIndexes(folderIds) {
  const keep = new Set(folderIds)
  for (const map of [state.hashSetByFolder, state.candidatesByFolder, state.lastBackfillAt]) {
    for (const id of map.keys()) if (!keep.has(id)) map.delete(id)
  }
}

async function performBackfillFolder(folderId, options = {}) {
  const { force = false, freshMs = BACKFILL_FRESH_MS, current = () => true } = options
  if (!folderId || !current()) return false
  if (!force && state.lastBackfillAt.has(folderId) &&
      Date.now() - state.lastBackfillAt.get(folderId) < freshMs) return true

  state.indexingFolderId = folderId
  state.indexingProgress = 0
  state.indexingTotal = 0
  scheduleRender()

  const hashes = new Set()
  const candidates = new Map()
  try {
    assertCurrentLibrary()
    const items = await readHost(() => eagle.item.get({ folders: [folderId] }))
    if (!current()) return false
    if (!Array.isArray(items)) throw problem(ERROR_CODES.BACKFILL_FAILED)
    state.indexingTotal = items.length
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item && !item.isDeleted) {
        const hash = pngHashFromItem(item)
        if (hash) {
          hashes.add(hash)
        } else if (item.id && Number.isSafeInteger(item.size) && item.size > 0) {
          // 只留 ID。文件路径有时是宿主按当前资源库动态生成的 getter。
          if (!candidates.has(item.size)) candidates.set(item.size, [])
          candidates.get(item.size).push(item.id)
        }
      }
      if ((i + 1) % BACKFILL_YIELD_EVERY === 0) {
        state.indexingProgress = i + 1
        scheduleRender()
        await sleep(0)
        if (!current()) return false
      }
    }
    if (!current()) return false
    assertCurrentLibrary()
    state.hashSetByFolder.set(folderId, hashes)
    state.candidatesByFolder.set(folderId, candidates)
    state.lastBackfillAt.set(folderId, Date.now())
    eagle.log.info(`[clipboard-watcher] indexed metadata: items=${items.length} png=${hashes.size}`)
    return true
  } catch (err) {
    if (!current()) return false
    eagle.log.error(`[clipboard-watcher] backfill failed: ${errorDetail(err)}`)
    setLastError(ERROR_CODES.BACKFILL_FAILED)
    return false
  } finally {
    state.indexingFolderId = null
    scheduleRender()
  }
}

// 非 PNG 只有在新输入大小完全相同且启用去重时，才按需核对本机已有的文件头。
async function alreadySaved(folderId, hash, size, current) {
  const hashes = state.hashSetByFolder.get(folderId)
  if (hashes && hashes.has(hash)) return true
  const candidates = state.candidatesByFolder.get(folderId)
  const ids = candidates && candidates.get(size)
  if (!ids) return false
  while (ids.length) {
    const id = ids[ids.length - 1]
    if (!current()) return false
    assertCurrentLibrary()
    const item = await readHost(() => eagle.item.getById(id))
    if (!current()) return false
    assertCurrentLibrary()
    if (!item || item.isDeleted || item.size !== size ||
        (Array.isArray(item.folders) && !item.folders.includes(folderId))) {
      ids.pop()
      continue
    }
    const prefix = await readHost(() => readFileHash(item.filePath))
    if (!current()) return false
    hashes.add(prefix.hash)
    ids.pop()
    if (!ids.length) candidates.delete(size)
    if (hashes.has(hash)) return true
  }
  candidates.delete(size)
  return hashes.has(hash)
}

function backfillFolder(folderId, options) {
  const task = backfillQueue.then(() => performBackfillFolder(folderId, options))
  backfillQueue = task.catch(() => {})
  return task
}

async function backfillFolders(folderIds, options) {
  const uniqueIds = new Set((Array.isArray(folderIds) ? folderIds : []).filter(Boolean))
  for (const folderId of uniqueIds) {
    if (!await backfillFolder(folderId, options)) return false
  }
  return true
}

module.exports = {
  flattenFolders,
  refreshFolders,
  backfillFolder,
  backfillFolders,
  pruneFolderIndexes,
  alreadySaved,
}
