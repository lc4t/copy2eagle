/*
 * lib/notification.js — eagle.notification 包装 + 节流
 */

const { NOTIFICATION_MIN_GAP_MS } = require('./constants')
const { state } = require('./state')
const { t } = require('./i18n')
const { errorDetail } = require('./utils')

let lastNotificationAt = 0

function withinThrottle() {
  const now = Date.now()
  if (now - lastNotificationAt < NOTIFICATION_MIN_GAP_MS) return true
  lastNotificationAt = now
  return false
}

async function show(title, description) {
  try {
    if (typeof eagle.notification?.show === 'function') {
      await eagle.notification.show({ title, description })
    }
  } catch (err) {
    eagle.log.warn(`[clipboard-watcher] notification failed: ${errorDetail(err)}`)
  }
}

function maybeNotify(folderLabel, count) {
  if (!state.config || !state.config.notifyOnImport) return
  if (withinThrottle()) return
  const desc = count && count > 1
    ? t('notify.multi_saved_to', null, folderLabel, count)
    : t('notify.saved_to', null, folderLabel)
  return show(t('notify.title_normal'), desc)
}

function maybeNotifyError(description) {
  if (!state.config || !state.config.notifyOnImport) return
  if (withinThrottle()) return
  return show(t('notify.title_error'), description)
}

module.exports = { maybeNotify, maybeNotifyError }
