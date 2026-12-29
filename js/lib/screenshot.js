/*
 * lib/screenshot.js — 选区截图只写剪贴板，沿用正常轮询和导入检查。
 */
const os = require('os')
const platform = require('./platform')
const { ERROR_CODES } = require('./constants')
const { state, scheduleRender, setLastError } = require('./state')
const { readChangeCount } = require('./clipboard')

let captureTask = null

function cancelScreenshot() {
  if (!captureTask) return
  captureTask.cancelled = true
  captureTask.child?.kill()
}

async function triggerScreenshot(current, pickup) {
  const { startCapture, host } = platform()
  if (!startCapture || os.platform() !== host) {
    setLastError(ERROR_CODES.SCREENSHOT_UNSUPPORTED)
    scheduleRender()
    return false
  }
  if (state.capturing) return false
  const task = { cancelled: false }
  captureTask = task
  state.capturing = true
  state.lastScreenshotAt = 0
  scheduleRender()
  try {
    const watching = current()
    const before = watching ? await readChangeCount() : null
    if (task.cancelled) return false
    await new Promise((resolve, reject) => {
      task.child = startCapture(err => err ? reject(err) : resolve())
    })
    if (task.cancelled) return false
    if ([ERROR_CODES.SCREENSHOT_FAILED, ERROR_CODES.SCREENSHOT_UNVERIFIED].includes(state.lastError)) {
      setLastError(null)
    }
    if (!watching || !current()) return true
    const after = await readChangeCount()
    if (task.cancelled || !current()) return false
    // 取消选区也可能正常退出。缺任一序号时保留原基线，让下一轮只处理真实复制。
    if (before === null || after === null) {
      setLastError(ERROR_CODES.SCREENSHOT_UNVERIFIED)
      return false
    }
    if (before === after) return false
    // 这次选区的序号已由系统返回，交给同一条轮询链判断后续是否又发生了复制。
    state.observedChange = after
    state.lastScreenshotAt = Date.now()
  } catch (err) {
    if (task.cancelled) return false
    const code = Number.isInteger(err?.code) ? err.code : 'unavailable'
    eagle.log.warn(`[clipboard-watcher] screen capture failed (${code})`)
    setLastError(ERROR_CODES.SCREENSHOT_FAILED)
    return false
  } finally {
    captureTask = null
    state.capturing = false
    scheduleRender()
  }
  // 空闲轮询的间隔可达 5 秒。截图成功后主动唤醒同一条轮询，不创建第二个定时器。
  if (current()) await pickup()
  return true
}

module.exports = { triggerScreenshot, cancelScreenshot }
