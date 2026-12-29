const os = require('os')

/** Windows 开发诊断默认关闭。只接受固定事件名和数字/布尔状态，禁止记录剪贴板、文件名和目录。 */
function traceWin(event, fields = {}) {
  if (os.platform() !== 'win32' || typeof process === 'undefined' || process.env?.CW_WIN_TRACE !== '1') return
  try {
    const values = { at: Date.now(), event }
    // 诊断专用的宿主属性只能在启用诊断后读取，取值失败不得打断业务。
    const data = typeof fields === 'function' ? fields() : fields
    for (const [key, value] of Object.entries(data)) {
      if (typeof value === 'boolean' || Number.isFinite(value)) values[key] = value
    }
    eagle.log.info('[cw-win] ' + JSON.stringify(values))
  } catch {} // 诊断失败不应影响监听和导入
}

function traceCreation(plugin) {
  traceWin('create', () => ({ windows: plugin?.manifest?.platform === 'win', service: !!plugin?.manifest?.main?.serviceMode }))
}

function bindDiagnostics() {
  if (typeof eagle.onPluginHide === 'function') eagle.onPluginHide(() => traceWin('hide'))
}

module.exports = { trace: traceWin, traceCreation, bindDiagnostics }
