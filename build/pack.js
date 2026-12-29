#!/usr/bin/env node
'use strict'

// 每次从一个空归档开始。zip 更新旧归档会保留上一次构建的多余条目。
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { version } = require('../manifest.json')
const { files, verifyPackage } = require('./verify-package')

const root = path.join(__dirname, '..')
assert.match(version, /^\d+\.\d+\.\d+$/)
const output = path.join(root, `eagle-clipboard-watcher-${version}-all-local.eagleplugin`)
const work = fs.mkdtempSync(path.join(root, '.pack-'))
const archive = path.join(work, 'candidate.zip')

try {
  for (const file of files) {
    const name = path.join(root, file)
    assert.ok(fs.lstatSync(name).isFile() && fs.realpathSync(name) === name, `Invalid input: ${file}`)
  }
  execFileSync('zip', ['-X', '-q', archive, ...files], { cwd: root })
  const hash = verifyPackage(archive)
  fs.renameSync(archive, output)
  process.stdout.write(`Verified ${files.length} files in ${path.basename(output)} (${fs.statSync(output).size} bytes)\nSHA-256 ${hash}\n`)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}
