// 供直接加载源码和跨平台测试使用。正式包在入口选择系统，后续参数不得切换到另一平台。
const os = require('os')
module.exports = function platform(name = os.platform()) {
  if (name === 'win32') return require('./windows')
  if (name === 'darwin') return require('./macos')
  return { fileFormats: [], hints: { zh: {}, en: {} } }
}
