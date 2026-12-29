#!/usr/bin/env node
'use strict'

// 本机排障工具，不进入插件包。只检查已落盘的控制文件，不打开素材，不打印路径或文件内容。
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { compareVersions } = require('../js/lib/library')
const manifest = require('../manifest.json')

function run(file, args) {
  return execFileSync(file, args, {
    timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32768,
  }).trim()
}

function localField(file, key, execute = run) {
  try {
    const raw = execute('/usr/bin/stat', ['-f', '%p %f %b %z', file])
    const [mode, flags, blocks, size] = raw.split(' ')
    if (!/^100[0-7]{3}$/.test(mode) || !/^\d+$/.test(flags) ||
        (Number(flags) & 0x40000000) || !(Number(blocks) > 0) ||
        !(Number(size) > 0 && Number(size) <= 16 * 1024 * 1024)) return null
    return execute('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', '--', file])
  } catch {
    return null
  }
}

function diagnose(field = localField) {
  const base = path.join(os.homedir(), 'Library/Application Support/Eagle')
  const root = field(path.join(base, 'Settings'), 'rootDir')
  const known = root && path.isAbsolute(root) && root.endsWith('.library')
  const version = value => typeof value === 'string' && /^v?\d+(?:\.\d+){0,3}$/.test(value) &&
    value.replace(/^v/, '').split('.').every(n => Number.isSafeInteger(Number(n))) ? value : null
  const app = version(field('/Applications/Eagle.app/Contents/Info.plist', 'CFBundleShortVersionString'))
  const library = known ? version(field(path.join(root, 'metadata.json'), 'applicationVersion')) : null
  const install = id => version(field(path.join(base, 'Plugins', id, 'manifest.json'), 'version'))
  let compatibility = '未能确认，未下载或不可读的文件会被跳过'
  if (app && library) {
    compatibility = compareVersions(app, library) < 0 ? '资源库版本较高，暂停写入' : '未发现资源库版本高于此应用'
  }
  return {
    checkedAt: new Date().toISOString(),
    eagleInApplications: app,
    libraryVersion: library,
    iCloudPath: known ? root.includes('/Mobile Documents/com~apple~CloudDocs/') : null,
    compatibility,
    installedOldId: install('CLIPBOARD_WATCHER_001'),
    installedCurrentId: install(manifest.id),
    projectVersion: manifest.version,
  }
}

if (require.main === module) {
  if (os.platform() !== 'darwin') {
    process.stderr.write('此诊断仅适用于 macOS。\n')
    process.exitCode = 1
  } else {
    process.stdout.write(JSON.stringify(diagnose(), null, 2) + '\n')
  }
}

module.exports = { diagnose, localField }
