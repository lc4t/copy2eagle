#!/usr/bin/env node
'use strict'

// 校验本项目构建或 Eagle 导出的安装包。只在内存中比对，不将归档解压到用户目录。
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { version } = require('../manifest.json')

const root = path.join(__dirname, '..')
const files = ['manifest.json', 'index.html', 'logo.png', 'js/bundle.js', 'README.md', 'LICENSE']

function checkEntries(entries, allowDirectory) {
  // Eagle 4.0.0 的导出物包含一个显式的 js/ 目录项。
  const expected = allowDirectory && entries.includes('js/') ? [...files, 'js/'] : [...files]
  assert.deepEqual([...entries].sort(), expected.sort(), 'Unexpected package entries')
}

function verifyPackage(archive, allowDirectory = false) {
  const { renderReleaseBundle } = require('./bundle')
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
  assert.equal(manifest.platform, 'all')
  assert.equal(manifest.arch, 'all')
  assert.equal(manifest.name, '剪贴板图片留存')
  assert.equal(manifest.main.url, 'index.html')
  assert.equal(manifest.id, '06343a32-d63f-4a04-bdcc-a0ca1e6f12aa')
  assert.equal(manifest.version, require('../package.json').version)
  assert.equal(manifest.main.serviceMode, true)
  assert.equal(manifest.devTools, false)
  assert.equal(fs.readFileSync(path.join(root, 'js/bundle.js'), 'utf8'), renderReleaseBundle(),
    'Expected a fresh macOS + Windows release bundle')
  const zip = path.resolve(archive)
  const unzip = (...args) => execFileSync('unzip', args, {
    cwd: root, maxBuffer: 8 * 1024 * 1024, timeout: 15000,
  })
  const entries = unzip('-Z1', zip).toString().replace(/\r?\n$/, '').split(/\r?\n/)
  checkEntries(entries, allowDirectory)
  const metadata = unzip('-Z', '-l', zip).toString().split('\n')
  const regular = metadata.filter(line => /^-[rwx-]{9}\s/.test(line))
  assert.equal(regular.length, files.length, 'Expected six regular files')
  if (entries.includes('js/')) {
    assert.ok(metadata.some(line => /^d[rwx-]{9}\s+\S+\s+\S+\s+0\s+.* js\/$/.test(line)),
      'Expected an empty js/ directory entry')
  }
  unzip('-tqq', zip)
  for (const name of files) {
    const source = path.join(root, name)
    assert.ok(fs.lstatSync(source).isFile() && fs.realpathSync(source) === source, `Invalid input: ${name}`)
    assert.ok(unzip('-p', zip, name).equals(fs.readFileSync(source)), `Stale package file: ${name}`)
  }
  return createHash('sha256').update(fs.readFileSync(zip)).digest('hex')
}

if (require.main === module) {
  const archive = process.argv[2] || path.join(root, `eagle-clipboard-watcher-${version}-macos-windows.eagleplugin`)
  const hash = verifyPackage(archive, true)
  process.stdout.write(`Verified ${files.length} files in ${path.basename(archive)} (${fs.statSync(archive).size} bytes)\nSHA-256 ${hash}\n`)
}

module.exports = { files, checkEntries, verifyPackage }
