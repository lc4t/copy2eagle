/*
 * lib/i18n.js — 字符串集中 + locale bootstrap
 *
 * 用法：const { t } = require('./lib/i18n'); t('errors.POLL_FAILED')
 *
 * 中英文案使用相同键名。
 */

const { hints } = require('./platform')()

const zh = {
  errors: {
    CONFIG_LOAD_FAILED: '之前的设置读不出来了，已经恢复默认设置。',
    CONFIG_SAVE_FAILED: '设置保存不上，过会儿再试。',
    FOLDER_FETCH_FAILED: '读不到 Eagle 的文件夹列表，确认 Eagle 还开着？',
    NO_FOLDER_SELECTED: '先选一个目标文件夹。',
    SCREENSHOT_UNSUPPORTED: '当前系统暂不支持「立即截图」按钮，请用系统截图（截图结果要进剪贴板）。',
    SCREENSHOT_UNVERIFIED: '无法确认剪贴板是否更新，请在「最近保存」中核对截图。',
    SCREENSHOT_FAILED: hints.zh.captureFailed || hints.zh.capture || '截图失败。',
    BACKFILL_FAILED: '没能读完已保存记录，自动保存已暂停。请在「设置」中刷新已保存记录。',
    POLL_FAILED: '暂时读不到剪贴板，将自动重试。',
    IMPORT_FAILED: 'Eagle 未确认保存结果，已暂停。请先核对目标文件夹，再刷新已保存记录。',
    TMP_WRITE_FAILED: '临时图片写入失败，已暂停。请检查可用空间，再重新开启自动保存。',
    LIBRARY_NEWER: '资源库由较新版 Eagle 保存，自动保存已暂停。请将各设备上的 Eagle 更新到兼容版本，等同步完成后重新打开资源库。',
    LIBRARY_UNAVAILABLE: '暂时无法确认资源库版本，已暂停。请等资源库加载和同步完成，再重新开启自动保存。',
    LIBRARY_CHANGED: '资源库已切换。请确认保存位置，再开启自动保存。',
    FOLDER_MISSING: '当前资源库中找不到目标文件夹，已暂停。请重新选择保存位置。',
    FILE_UNAVAILABLE: '有文件未能读取。请确认原图已下载到本机，再重新复制。',
    INSTANCE_UNAVAILABLE: '无法确认是否有其他插件实例在运行。自动保存已暂停，将自动重试。',
    INSTANCE_CONFLICT: (otherVersion) =>
      `另一个「剪贴板图片留存」实例（v${otherVersion}）正在运行。请在插件管理中只启用一份，留意开发版和安装版是否同时运行。`,
    UNKNOWN: '出错了，可以打开 Eagle 日志面板看看详情。',
  },
  status: {
    running: '正在运行',
    waiting: '等待 Eagle 响应',
    paused: '已暂停',
    idle: '自动保存已关闭',
    error: '出错了',
    indexing: '正在整理文件夹内容',
    indexing_with_total: (p, t) => `正在整理文件夹内容 ${p}/${t}`,
    today_count: (n) => `今日 ${n} 张`,
    lifetime_count: (n) => `累计 ${n} 张`,
    retry_in: (sec) => `暂时读不到剪贴板，${sec} 秒后再试`,
  },
  fields: {
    title: '剪贴板图片留存',
    settings: '设置',
    back: '返回',
    folder_label: '保存位置',
    folder_placeholder_select: '选择文件夹',
    folder_missing: '文件夹不可用，请重新选择',
    folder_placeholder_empty: '暂无文件夹',
    folder_hint_empty: '请先在 Eagle 新建文件夹，再打开插件。',
    enable_label: '自动保存复制的图片',
    screenshot_button: '立即截图',
    screenshot_busy: '正在框选…',
    screenshot_hint_unsupported: hints.zh.capture,
    screenshot_hint_no_folder: '先选择文件夹，再开启自动保存。',
    screenshot_hint_not_running: '自动保存已关闭，截图只会进入剪贴板。',
    screenshot_hint_paused: '自动保存已暂停，请等恢复后再截图。',
    screenshot_hint_running: '拖动框选，松开保存到 Eagle。按 Esc 取消。',
    confirm_hint: '图片、截图和文件今后都保存在同一个文件夹。\n请确认保存位置，原有图片不会移动。',
    confirm_resume: '确认并开启自动保存',
    confirm_only: '确认保存位置',
    pending: '请确认保存位置',
    recent_label: '最近保存',
    source_clipboard: '剪贴板图片',
    source_screenshot: '选区截图',
    recent_empty: '本次还没有保存记录',
    recent_ready: '复制一张图片，就会出现在这里',
    recent_open_in_eagle: '在 Eagle 中打开',
    options: '保存选项',
    duplicate_label: '重复图片',
    duplicate_skip: '跳过',
    duplicate_allow: '再存一份',
    duplicate_hint: '跳过当前文件夹中已识别的相同图片。',
    allow_hint: '想再存同一张剪贴板图片，请等 30 秒再复制。\n若 Eagle 提示重复，请选「保留两者」。',
    reset_index_default: '刷新已保存记录',
    reset_index_hint: '删图后想再存一次，请先开启自动保存。\n刷新记录后，再复制一次图片。',
    notify_label: '保存后通知我',
    mixed_label: '复制图文时也保存图片',
    multi_file_label: '保存复制的图片文件',
    multi_file_hint: hints.zh.multi,
    naming: '命名与标签',
    tags_label: '标签，用逗号分隔',
    name_template_label: '图片命名模板',
    name_template_hint: '{source} 来源、{dims} 尺寸、{timestamp} 日期和时间、{date} 日期、{time} 时间、{hostname} 电脑名、{count} 今日序号、{lifetime} 累计序号。复制文件时保留原名。',
    name_template_help: '可用变量',
    name_template_preview_label: '预览',
    name_template_reset: '恢复默认',
    background: '后台监听',
    interval_label: '检查间隔',
    interval_unit: '秒',
    interval_hint: hints.zh.interval,
    reset_index_indexing: (p, t) => `正在整理 ${p}/${t || '…'}`,
  },
  notify: {
    title_normal: '剪贴板图片留存',
    title_error: '剪贴板图片留存 · 出错了',
    saved_to: (label) => `已保存到 ${label}`,
    multi_saved_to: (label, n) => `已保存到 ${label}（${n} 张）`,
    import_failed: '保存到 Eagle 失败',
    tmp_failed: '写入临时文件失败（磁盘满？）',
    multi_failed: (n) => `有 ${n} 个文件无法读取，请确认原图已下载到本机`,
  },
}

const en = {
  errors: {
    CONFIG_LOAD_FAILED: "Couldn't read your previous settings. Defaults restored.",
    CONFIG_SAVE_FAILED: "Couldn't save settings. Try again in a moment.",
    FOLDER_FETCH_FAILED: "Can't read Eagle's folder list. Is Eagle still running?",
    NO_FOLDER_SELECTED: 'Pick a destination folder first.',
    SCREENSHOT_UNSUPPORTED: 'Use your system screenshot tool to copy a selection to the clipboard.',
    SCREENSHOT_UNVERIFIED: 'Could not verify a clipboard change. Check Recent saves for your screenshot.',
    SCREENSHOT_FAILED: hints.en.captureFailed || hints.en.capture || 'Capture failed.',
    BACKFILL_FAILED: 'Auto-save paused. Use Refresh save history in Settings to check the folder again.',
    POLL_FAILED: 'Unable to read the clipboard. Retrying automatically.',
    IMPORT_FAILED: 'Eagle did not confirm the import. Check the destination, then refresh save history to resume.',
    TMP_WRITE_FAILED: 'Auto-save paused. Check free disk space and turn auto-save back on.',
    LIBRARY_NEWER: 'Auto-save paused. A newer Eagle version saved this library. Update Eagle on your devices, finish syncing, then reopen the library.',
    LIBRARY_UNAVAILABLE: 'Cannot verify this library yet. Wait for loading and sync to finish, then turn auto-save back on.',
    LIBRARY_CHANGED: 'Library changed. Check your destination, then turn auto-save back on.',
    FOLDER_MISSING: 'Destination unavailable in this library. Choose another folder.',
    FILE_UNAVAILABLE: 'Some files could not be read. Download the originals to your computer and copy them again.',
    INSTANCE_UNAVAILABLE: 'Unable to verify exclusive access. Auto-save paused. Retrying automatically.',
    INSTANCE_CONFLICT: (otherVersion) =>
      `Another copy of this plugin (v${otherVersion}) is active. Keep only one installed or development copy enabled in Eagle.`,
    UNKNOWN: 'Something went wrong. Check the Eagle log panel for details.',
  },
  status: {
    running: 'Running',
    waiting: 'Waiting for Eagle',
    paused: 'Paused',
    idle: 'Auto-save off',
    error: 'Error',
    indexing: 'Indexing folder contents',
    indexing_with_total: (p, t) => `Indexing folder contents ${p}/${t}`,
    today_count: (n) => `${n} today`,
    lifetime_count: (n) => `${n} total`,
    retry_in: (sec) => `Can't read the clipboard right now. Retrying in ${sec}s.`,
  },
  fields: {
    title: 'Clipboard Image Archive',
    settings: 'Settings',
    back: 'Back',
    folder_label: 'Save to',
    folder_placeholder_select: 'Choose a folder',
    folder_missing: 'Unavailable. Choose another',
    folder_placeholder_empty: 'No folders yet',
    folder_hint_empty: 'Create a folder in Eagle, then reopen the plugin.',
    enable_label: 'Auto-save copied images',
    screenshot_button: 'Take Screenshot',
    screenshot_busy: 'Selecting…',
    screenshot_hint_unsupported: hints.en.capture,
    screenshot_hint_no_folder: 'Choose a folder, then turn on auto-save.',
    screenshot_hint_not_running: 'Auto-save is off. Screenshots go to the clipboard only.',
    screenshot_hint_paused: 'Wait for auto-save to resume before capturing.',
    screenshot_hint_running: 'Drag to select. Release to save in Eagle. Esc cancels.',
    confirm_hint: 'Confirm one folder for new images, screenshots and files. Existing images stay where they are.',
    confirm_resume: 'Confirm and turn on auto-save',
    confirm_only: 'Confirm folder',
    pending: 'Confirm your folder',
    recent_label: 'Recent saves',
    source_clipboard: 'Clipboard image',
    source_screenshot: 'Screenshot',
    recent_empty: 'No images saved this session',
    recent_ready: 'Copy an image to see it here',
    recent_open_in_eagle: 'Open in Eagle',
    options: 'Saving',
    duplicate_label: 'Duplicate images',
    duplicate_skip: 'Skip',
    duplicate_allow: 'Save another copy',
    duplicate_hint: 'Skip matching images found in this folder.',
    allow_hint: 'Wait 30 seconds before copying the same image again. If Eagle asks about duplicates, keep both copies.',
    reset_index_default: 'Refresh save history',
    reset_index_hint: 'To save an image you deleted, turn on auto-save, refresh the history, then copy it again.',
    notify_label: 'Notify me after saving',
    mixed_label: 'Save images copied with text',
    multi_file_label: 'Save copied image files',
    multi_file_hint: hints.en.multi,
    naming: 'Names and tags',
    tags_label: 'Tags separated by commas',
    name_template_label: 'Name template',
    name_template_hint: '{source} origin, {dims} dimensions, {timestamp} date and time, {date} date, {time} time, {hostname} computer name, {count} daily number, {lifetime} total number. Copied files keep their names.',
    name_template_help: 'Available fields',
    name_template_preview_label: 'Preview',
    name_template_reset: 'Reset',
    background: 'Background monitoring',
    interval_label: 'Check interval',
    interval_unit: 's',
    interval_hint: hints.en.interval,
    reset_index_indexing: (p, t) => `Indexing ${p}/${t || '…'}`,
  },
  notify: {
    title_normal: 'Clipboard Image Archive',
    title_error: 'Clipboard Image Archive · Error',
    saved_to: (label) => `Saved to ${label}`,
    multi_saved_to: (label, n) => `Saved to ${label} (${n})`,
    import_failed: 'Save to Eagle failed',
    tmp_failed: 'Temp file write failed (disk full?)',
    multi_failed: (n) => `Could not read ${n} file(s). Download the originals to your computer.`,
  },
}

const messages = { zh, en }
let currentLocale = 'zh'

/**
 * 根据 path 取消息。支持 'errors.POLL_FAILED' 或 'status.today_count'（函数）。
 * 函数项：调用 t('status.today_count', null, 42) → "今日 42 张"
 * 缺失时回退 fallback 或 path 本身。
 */
function t(path, fallback, ...args) {
  const parts = path.split('.')
  let v = messages[currentLocale]
  for (const p of parts) {
    if (!v || typeof v !== 'object') return fallback || path
    v = v[p]
  }
  if (typeof v === 'function') return v(...args)
  if (v === undefined || v === null) return fallback || path
  return v
}

function setLocale(locale) {
  if (messages[locale]) {
    currentLocale = locale
    return true
  }
  return false
}

function detectLocale() {
  // Eagle 可以独立设置界面语言。较旧的宿主取不到语言时再用系统语言。
  try {
    const appLanguage = eagle.app.locale
    if (/^en(?:$|[-_])/i.test(appLanguage)) return 'en'
    if (/^zh(?:$|[-_])/i.test(appLanguage)) return 'zh'
  } catch {}
  return /^en(?:$|[-_])/i.test(globalThis.navigator?.language) ? 'en' : 'zh'
}

module.exports = { t, setLocale, detectLocale, getLocale: () => currentLocale, messages }
