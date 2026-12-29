/* ui.js — 主面板和设置页使用同一份宿主快照。切换页面不重建监听器。 */
const { t, getLocale } = require('./lib/i18n')
const { errorDetail } = require('./lib/utils')
const $ = id => document.getElementById(id)
const field = key => t('fields.' + key)
const CW = window.ClipboardWatcher
let bound = false
let localeLabel
let shownFolders
let previousRecent

function labels() {
  localeLabel = field('title')
  document.title = localeLabel
  document.documentElement.lang = getLocale() === 'zh' ? 'zh-CN' : 'en'
  document.querySelector('h1').textContent = localeLabel
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = field(el.dataset.i18n)
  shownFolders = previousRecent = null
}

function renderStatus(s) {
  const waiting = s.waiting && s.config.enabled
  let message
  if (s.config.needsFolderConfirmation) message = field('pending')
  else if (waiting) message = t('status.waiting')
  else if (s.indexing) {
    const { progress, total } = s.indexing
    message = total > 0 ? t('status.indexing_with_total', null, progress, total) : t('status.indexing')
  } else if (s.runtimeStatus === 'error') message = t(s.config.enabled ? 'status.paused' : 'status.error')
  else message = t(s.runtimeStatus === 'running' ? 'status.running' : 'status.idle')
  $('cw-status-dot').dataset.status = waiting || s.indexing || s.config.needsFolderConfirmation ? 'waiting' : s.runtimeStatus
  $('cw-status-text').textContent = message
  const count = t('status.today_count', null, s.todayCount)
  $('cw-status-count').textContent = s.lifetimeCount
    ? count + '  ·  ' + t('status.lifetime_count', null, s.lifetimeCount) : count

  const banner = $('cw-error-banner')
  let error = ''
  if (s.lastError === 'POLL_FAILED' && s.retryRemainingSec > 0) {
    error = t('status.retry_in', null, s.retryRemainingSec)
  } else if (s.lastError) {
    error = t('errors.' + s.lastError, t('errors.UNKNOWN'), s.instanceConflict?.otherVersion || '?')
  }
  if (banner.textContent !== error) banner.textContent = error
  banner.hidden = !error
}

function renderFolder({ folders, config, folderLabel }) {
  const select = $('cw-folder')
  const current = config.folderId || ''
  const blank = field(folders.length ? 'folder_placeholder_select' : 'folder_placeholder_empty')
  // Eagle 刷新目录时才替换数组，倒计时和导入进度不重建下拉菜单。
  if (shownFolders?.folders !== folders || shownFolders.current !== current) {
    const options = document.createDocumentFragment()
    options.appendChild(new Option(blank, ''))
    if (current && !folderLabel) {
      const missing = new Option(field('folder_missing'), current)
      missing.disabled = true
      options.appendChild(missing)
    }
    for (const folder of folders) options.appendChild(new Option(folder.label, folder.id))
    select.replaceChildren(options)
    shownFolders = { folders, current }
  }
  select.value = current
  select.disabled = !folders.length
  select.title = folderLabel || ''
  const hint = $('cw-folder-hint')
  hint.textContent = folderLabel || (current ? field('folder_missing') : blank)
  hint.classList.toggle('muted', !folderLabel)
  const pending = config.needsFolderConfirmation
  const toggle = $('cw-enabled')
  toggle.checked = config.enabled
  toggle.disabled = pending || (!config.enabled && !folderLabel)
  $('cw-confirmation').hidden = !pending
  $('cw-capture').hidden = pending
  const confirm = $('cw-confirm')
  $('cw-confirm-folder').textContent = folderLabel || field(folders.length ? 'folder_placeholder_select' : 'folder_hint_empty')
  confirm.disabled = !pending || !folderLabel
  confirm.textContent = field(config.resumeOnConfirm ? 'confirm_resume' : 'confirm_only')
}

function renderCapture(s) {
  const paused = s.config.enabled && (s.runtimeStatus !== 'running' || s.waiting || s.indexing)
  const button = $('cw-screenshot')
  button.hidden = !s.captureSupported
  button.disabled = !s.captureSupported || !s.folderLabel || !!paused || s.capturing || s.config.needsFolderConfirmation
  $('cw-screenshot-label').textContent = field(s.capturing ? 'screenshot_busy' : 'screenshot_button')
  let hint = 'screenshot_hint_running'
  if (!s.folders.length) hint = 'folder_hint_empty'
  else if (!s.folderLabel) hint = 'screenshot_hint_no_folder'
  else if (paused) hint = 'screenshot_hint_paused'
  else if (!s.captureSupported) hint = 'screenshot_hint_unsupported'
  else if (!s.config.enabled) hint = 'screenshot_hint_not_running'
  $('cw-screenshot-hint').textContent = field(hint)
}

function renderInterval(seconds) {
  const value = seconds.toFixed(1) + ' ' + field('interval_unit')
  $('cw-interval-value').textContent = value
  $('cw-interval').setAttribute('aria-valuetext', value)
}

function previewName() {
  $('cw-name-template-preview').textContent = CW.previewNameTemplate($('cw-name-template').value || CW.DEFAULT_NAME_TEMPLATE)
}

function renderPreferences(s) {
  if ($('cw-preferences').hidden) return
  const config = s.config
  const interval = $('cw-interval')
  if (document.activeElement !== interval) interval.value = config.intervalMs / 1000
  renderInterval(Number(interval.value))
  const tags = $('cw-tags')
  if (document.activeElement !== tags) tags.value = config.tags
  tags.placeholder = s.defaults.tags
  const template = $('cw-name-template')
  if (document.activeElement !== template) template.value = config.nameTemplate
  template.placeholder = CW.DEFAULT_NAME_TEMPLATE
  previewName()
  for (const input of document.getElementsByName('cw-duplicate')) input.checked = input.value === config.duplicateStrategy
  $('cw-duplicate-hint').textContent = field(config.duplicateStrategy === 'skip' ? 'duplicate_hint' : 'allow_hint')
  $('cw-notify').checked = config.notifyOnImport
  $('cw-mixed').checked = config.importMixedContent
  $('cw-multi-file').checked = config.importMultipleFiles
  const reset = $('cw-reset-index')
  reset.disabled = !config.enabled || !s.folderLabel || !!s.indexing || s.waiting || s.capturing
  reset.textContent = s.indexing
    ? t('fields.reset_index_indexing', null, s.indexing.progress, s.indexing.total)
    : field('reset_index_default')
}

function recentItem(entry) {
  const row = document.createElement(entry.itemId ? 'button' : 'div')
  row.className = 'item'
  const svg = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(svg, 'svg')
  icon.setAttribute('class', 'icon')
  icon.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS(svg, 'use')
  const kind = ['files', 'screenshot'].includes(entry.source) ? entry.source : 'clipboard'
  use.setAttribute('href', '#icon-' + kind)
  icon.appendChild(use)
  const details = document.createElement('span')
  details.className = 'details'
  // 默认文件名自带时间。列表单独显示时间，完整文件名保留在悬浮提示中。
  const original = kind === 'clipboard' ? 'Clipboard' : 'Screenshot'
  const generated = [original, entry.dims, entry.importedAt].filter(Boolean).join(' ')
  const simple = kind !== 'files' && entry.name === generated
  const name = simple ? field('source_' + kind) : entry.name
  const summary = [entry.folderLabel, simple && entry.dims?.replace('x', ' × ')].filter(Boolean).join('  ·  ')
  for (const [style, text] of [['name', name], ['muted', summary]]) {
    const part = document.createElement('span')
    part.className = style + ' truncate'
    part.textContent = text || ''
    details.appendChild(part)
  }
  const time = document.createElement('time')
  time.textContent = entry.importedAt.slice(-8)
  time.dateTime = entry.importedAt.replace(' ', 'T')
  row.append(icon, details, time)
  row.title = [entry.name, entry.folderLabel, entry.importedAt].filter(Boolean).join('\n')
  if (entry.itemId) {
    row.type = 'button'
    row.title += '\n' + field('recent_open_in_eagle')
    row.addEventListener('click', () => safeAction('openItem', () => CW.openItem(entry.itemId)))
  }
  return row
}

function renderRecent(s) {
  const list = s.recentImports
  const box = $('cw-recent')
  $('cw-empty').hidden = !!list.length
  $('cw-empty-text').textContent = field(s.runtimeStatus === 'running' ? 'recent_ready' : 'recent_empty')
  box.hidden = !list.length
  if (previousRecent?.length === list.length && list.every((entry, i) => entry === previousRecent[i])) return
  previousRecent = list
  box.replaceChildren(...list.map(recentItem))
}

function render() {
  if (!bound || !CW?.state.config) return
  const s = CW.getSnapshot()
  if (localeLabel !== field('title')) labels()
  document.documentElement.dataset.theme = s.isDark ? 'dark' : 'light'
  renderStatus(s)
  renderFolder(s)
  renderCapture(s)
  renderRecent(s)
  renderPreferences(s)
}

async function safeAction(label, fn) {
  try {
    await fn()
  } catch (err) {
    eagle.log.error('[clipboard-watcher] ui action ' + label + ' failed: ' + errorDetail(err))
    if (!CW.state.lastError) CW.state.lastError = 'UNKNOWN'
  } finally {
    render()
  }
}

function showPreferences(show) {
  // 焦点还在输入框时，先由 change 提交编辑，再切换页面。
  document.activeElement?.blur()
  $('cw-main-bar').hidden = $('cw-home').hidden = show
  $('cw-prefs-bar').hidden = $('cw-preferences').hidden = !show
  if (show) $('cw-preferences').scrollTop = 0
  render()
  $(show ? 'cw-back' : 'cw-settings').focus({ preventScroll: true })
}

function bindEvents() {
  if (bound || !CW) return
  bound = true
  labels()
  render()
  $('cw-settings').addEventListener('click', () => showPreferences(true))
  $('cw-back').addEventListener('click', () => showPreferences(false))
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || $('cw-preferences').hidden) return
    e.preventDefault()
    showPreferences(false)
  })
  const on = (name, action, event = 'change') => {
    $('cw-' + name).addEventListener(event, e => safeAction(name, () => action(e.target)))
  }
  on('folder', input => CW.selectFolder(input.value || null))
  on('enabled', input => input.checked ? CW.enableWatcher() : CW.disableWatcher())
  on('confirm', () => CW.confirmFolder($('cw-folder').value), 'click')
  on('screenshot', () => CW.triggerScreenshot(), 'click')
  $('cw-interval').addEventListener('input', e => renderInterval(Number(e.target.value)))
  on('interval', input => CW.updateIntervalMs(Math.round(Number(input.value) * 1000)))
  on('tags', input => CW.saveConfig({ tags: input.value }))
  on('notify', input => CW.saveConfig({ notifyOnImport: input.checked }))
  on('mixed', input => CW.saveConfig({ importMixedContent: input.checked }))
  on('multi-file', input => CW.saveConfig({ importMultipleFiles: input.checked }))
  for (const input of document.getElementsByName('cw-duplicate')) {
    input.addEventListener('change', () => {
      if (input.checked) safeAction('duplicateStrategy', () => CW.saveConfig({ duplicateStrategy: input.value }))
    })
  }
  on('reset-index', () => CW.resetFolderIndex(), 'click')
  $('cw-name-template').addEventListener('input', previewName)
  on('name-template', input => CW.saveConfig({ nameTemplate: input.value }))
  on('name-template-reset', () => CW.saveConfig({ nameTemplate: CW.DEFAULT_NAME_TEMPLATE }), 'click')
}

window.ClipboardWatcherUI = { render }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEvents)
else bindEvents()
