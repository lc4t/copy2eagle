#!/usr/bin/env node
'use strict'

// 只准备本地开发目录，不打包、不安装。目标已有文件时仅允许更新同一自测项目。
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { files } = require('../build/verify-package')

const source = path.join(__dirname, '..')
const manifest = require('../manifest.json')
const identity = {
  id: 'c1bd3fba-36fb-4b12-a9ff-f147b3772a80',
  platform: 'win',
  name: '剪贴板图片留存（Win 自测）',
}
assert.equal(manifest.platform, 'all')
assert.equal(manifest.main.serviceMode, true)
assert.equal(manifest.devTools, false)
assert.notEqual(manifest.id, identity.id)
assert.ok(process.argv.length === 3 && process.argv[2], 'Usage: node scripts/stage-windows.js <empty-directory>')
const out = path.resolve(process.argv[2])
// 同时校验父目录的真实位置，防止经大小写别名或目录联接写回源码树。
const target = path.join(fs.realpathSync(path.dirname(out)), path.basename(out))
const rel = path.relative(fs.realpathSync(source), target)
assert.ok(path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep),
  'Use a directory outside the source tree')

function plainDirectory(dir) {
  const info = fs.lstatSync(dir)
  assert.ok(info.isDirectory() && !info.isSymbolicLink(), 'Expected a plain directory')
}

if (!fs.existsSync(out)) fs.mkdirSync(out)
plainDirectory(out)
const existing = fs.readdirSync(out)
if (existing.length) {
  plainDirectory(path.join(out, 'js'))
  const names = existing.filter(name => name !== 'js')
  names.push(...fs.readdirSync(path.join(out, 'js')).map(name => 'js/' + name))
  assert.deepEqual(names.sort(), [...files].sort(), 'Unexpected files in development directory')
  for (const name of files) {
    const info = fs.lstatSync(path.join(out, name))
    assert.ok(info.isFile() && !info.isSymbolicLink() && info.nlink === 1, 'Refusing to replace linked files')
  }
  const previous = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'))
  for (const key of Object.keys(identity)) assert.equal(previous[key], identity[key], 'Different development plugin')
}

const { renderBundle } = require('../build/bundle')
const overrides = {
  'manifest.json': Buffer.from(JSON.stringify({ ...manifest, ...identity }, null, 2) + '\n'),
  'js/bundle.js': Buffer.from(renderBundle('win')),
  'README.md': fs.readFileSync(path.join(source, 'docs/windows-test-readme.md')),
}
const contents = files.map(name => [name, overrides[name] || fs.readFileSync(path.join(source, name))])
if (!existing.length) fs.mkdirSync(path.join(out, 'js'))
for (const [name, data] of contents) {
  const dest = path.join(out, name)
  if (!existing.length || !fs.readFileSync(dest).equals(data)) fs.writeFileSync(dest, data)
  assert.ok(fs.readFileSync(dest).equals(data), 'Staging failed: ' + name)
}
const hash = createHash('sha256').update(fs.readFileSync(path.join(out, 'js/bundle.js'))).digest('hex')
process.stdout.write(identity.name + ' ' + manifest.version + ' · bundle SHA-256 ' + hash + '\n')
