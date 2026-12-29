'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const manifest = require('../manifest.json')
const { messages } = require('../js/lib/i18n')
const { ERROR_CODES } = require('../js/lib/constants')
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')
const form = read('docs/plugin-center-submission.md')
const readme = read('README.md')

test('package allowlist accepts the Eagle directory entry but rejects extra, duplicate or missing files', () => {
  const { files, checkEntries } = require('../build/verify-package')
  checkEntries(files)
  checkEntries([...files, 'js/'].reverse(), true)
  assert.throws(() => checkEntries([...files, 'js/'], false))
  for (const extra of ['js/bundle.js', '../other', '.git/HEAD', 'old.eagleplugin', 'capture.js', '.env']) {
    assert.throws(() => checkEntries([...files, extra], true))
  }
  assert.throws(() => checkEntries(files.slice(1), true))
})

test('isolated Windows staging never rewrites the release runtime and only updates the same test identity', t => {
  const { execFileSync } = require('node:child_process')
  const { files } = require('../build/verify-package')
  const base = fs.realpathSync(require('node:os').tmpdir())
  const tmp = fs.mkdtempSync(path.join(base, 'cw-stage-'))
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(tmp)), base)
    assert.ok(path.basename(tmp).startsWith('cw-stage-'))
    fs.rmSync(tmp, { recursive: true })
  })
  const source = path.join(tmp, 'source')
  const out = path.join(tmp, 'win-plugin')
  const script = 'scripts/stage-windows.js'
  const inputs = [...files.filter(f => f !== 'js/bundle.js'), script, 'js/plugin.js', 'js/ui.js',
    'build/bundle.js', 'build/verify-package.js', 'js/lib', 'docs/windows-test-readme.md']
  for (const f of inputs) {
    fs.cpSync(path.join(__dirname, '..', f), path.join(source, f), { recursive: true })
  }
  const stage = dest => execFileSync(process.execPath, [script, dest], { cwd: source, stdio: 'pipe' })
  const mac = path.join(source, 'js/bundle.js')
  const build = require('../build/bundle')
  assert.equal(fs.existsSync(mac), false)
  assert.throws(() => stage(path.join(source, 'inside')))
  assert.equal(fs.existsSync(path.join(source, 'inside')), false)
  stage(out)
  assert.equal(fs.existsSync(mac), false)
  const marker = 'existing Mac file'
  fs.writeFileSync(mac, marker)
  stage(out)
  assert.equal(fs.readFileSync(mac, 'utf8'), marker)
  const readOut = name => fs.readFileSync(path.join(out, name))
  const identity = { id: 'c1bd3fba-36fb-4b12-a9ff-f147b3772a80', platform: 'win', name: '剪贴板图片留存（Win 自测）' }
  assert.deepEqual(JSON.parse(readOut('manifest.json')), { ...manifest, ...identity })
  assert.equal(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'), read('manifest.json'))
  assert.deepEqual(fs.readdirSync(out).sort(), [...files.filter(f => !f.includes('/')), 'js'].sort())
  assert.deepEqual(fs.readdirSync(path.join(out, 'js')), ['bundle.js'])
  for (const f of files.filter(f => !['manifest.json', 'js/bundle.js', 'README.md'].includes(f))) {
    assert.ok(readOut(f).equals(fs.readFileSync(path.join(source, f))))
  }
  assert.equal(readOut('js/bundle.js').toString(), build.renderBundle('win'))
  assert.notEqual(readOut('js/bundle.js').toString(), build.renderBundle('mac'))
  assert.equal(readOut('README.md').toString(), read('docs/windows-test-readme.md'))
  assert.match(readOut('README.md').toString(), /Win\+Shift\+S/)
  fs.writeFileSync(path.join(out, 'manifest.json'), read('manifest.json'))
  assert.throws(() => stage(out))
  assert.deepEqual(JSON.parse(readOut('manifest.json')), manifest)
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(identity))
  fs.writeFileSync(path.join(out, 'extra'), 'keep')
  assert.throws(() => stage(out))
  assert.equal(readOut('extra').toString(), 'keep')
})

function section(title) {
  const start = form.split(`### ${title}\n`)
  assert.equal(start.length, 2, `Expected one ${title}`)
  return start[1].split('\n##')[0].trim()
}

function inOrder(text, fields) {
  let pos = -1
  for (const field of fields) {
    pos = text.indexOf(field, pos + 1)
    assert.ok(pos >= 0, `Missing or misplaced step: ${field}`)
  }
}

test('store summaries fit 100 Unicode characters and describe both hosts', () => {
  for (const [title, keywords] of [
    ['中文短描述', ['macOS', 'Windows', '复制', '图片', '选区截图', '指定', 'Eagle', '文件夹']],
    ['English short description', ['macOS', 'Windows', 'copied images', 'region screenshots', 'Eagle folder']],
  ]) {
    const text = section(title).replace(/^>\s*/, '')
    assert.notEqual(text, manifest.name)
    assert.ok(!text.includes('\n') && Array.from(text).length <= 100)
    for (const term of keywords) assert.ok(text.includes(term), term)
  }
})

test('both store descriptions match the actual first-run labels, order and off state', () => {
  for (const text of [section('中文长描述'), readme]) {
    inOrder(text, ['打开', '选择目标 Eagle 文件夹', '开启', messages.zh.fields.enable_label,
      messages.zh.status.running, '复制一张图片', messages.zh.fields.screenshot_button])
    assert.match(text, /默认关闭/)
    assert.match(text, /只会进入剪贴板/)
  }
  const en = section('English long description')
  inOrder(en, ['Open', 'Choose a destination Eagle folder', 'Turn on', messages.en.fields.enable_label,
    messages.en.status.running, 'Copy an image', messages.en.fields.screenshot_button])
  assert.match(en, /off by default/)
  assert.match(en, /clipboard only/)
})

test('release instructions distinguish both platforms and match the manifest and privacy details', () => {
  for (const text of [form, readme]) {
    assert.doesNotMatch(text, /仅支持 macOS|macOS[- ]only|仅限 macOS|Windows 自测版|Win 自测|Ctrl\/Cmd|Cmd\/Ctrl/i)
    assert.match(text, /macOS[^\n]*立即截图/)
    assert.match(text, /Windows[^\n]*Win\+Shift\+S/)
    assert.match(text, /资源管理器[^\n]*Ctrl\+C/)
    assert.match(text, /Windows PowerShell/)
    assert.match(text, /位图/)
    assert.match(text, /Finder/)
    assert.match(text, /Cmd\+C/)
    assert.match(text, /不发起外部网络请求/)
    assert.match(text, /主机名/)
    assert.match(text, /来源路径/)
  }
  assert.ok(form.includes(`| Version | ${manifest.version} |`))
  assert.ok(form.includes(manifest.id))
  assert.equal(manifest.platform, 'all')
  assert.ok(form.includes('| Platform | macOS / Windows |'))
  for (const title of ['中文长描述', 'English long description']) {
    const text = section(title)
    for (const key of ['macOS', 'Windows', 'Win+Shift+S', 'Ctrl+C', 'Finder', 'Cmd+C', 'Windows PowerShell']) {
      assert.ok(text.includes(key), title + ' ' + key)
    }
    assert.match(text, /没有[「“]?立即截图|没有内置截图按钮|no (?:built-in )?(?:screenshot|“Take Screenshot”|Take Screenshot) button/i)
    assert.match(text, /位图|bitmap/i)
  }
  assert.equal(manifest.main.serviceMode, true)
  assert.equal(manifest.devTools, false)
  for (const locale of Object.values(messages)) {
    for (const code of Object.values(ERROR_CODES)) assert.ok(locale.errors[code], code)
  }
})

test('both sets of three listing screenshots are linked, distinct 1280 × 800 PNGs', () => {
  const seen = new Set()
  for (const prefix of ['', 'en-']) {
    for (const name of ['01-overview', '02-eagle-result', '03-settings']) {
      const file = `assets/plugin-center/screenshot-${prefix}${name}.png`
      assert.ok(form.includes(file), file)
      const png = fs.readFileSync(path.join(__dirname, '..', file))
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1280, 800])
      seen.add(require('node:crypto').createHash('sha256').update(png).digest('hex'))
    }
  }
  assert.equal(seen.size, 6)
})

test('diagnosis reports version skew without exposing library paths or opening cloud placeholders', () => {
  const { diagnose, localField } = require('../scripts/diagnose')
  const calls = []
  for (const flags of ['100644 1073741824 32 1200', '100644 0 0 1200', '120777 0 8 1024', '100644 0 8 999999999']) {
    assert.equal(localField('/not-a-user-path', 'version', cmd => { calls.push(cmd); return flags }), null)
  }
  assert.deepEqual(calls, Array(4).fill('/usr/bin/stat'))
  const fields = {
    rootDir: '/private/Fixture/Mobile Documents/com~apple~CloudDocs/Confidential.library',
    applicationVersion: '4.10.0', CFBundleShortVersionString: '4.9.0',
  }
  const result = diagnose((file, key) => fields[key] || null)
  assert.equal(result.iCloudPath, true)
  assert.match(result.compatibility, /暂停写入/)
  assert.doesNotMatch(JSON.stringify(result), /Confidential|private|Mobile Documents/)
  fields.applicationVersion = '99999999999999999999.0.0'
  assert.equal(diagnose((file, key) => fields[key] || null).libraryVersion, null)
})

test('graphics label the Mac panel and show the correct tools for both hosts', () => {
  const drawing = read('build/store-assets.swift')
  assert.doesNotMatch(drawing, /v1\.5\.3|macOS 插件|Windows[^\n]*Take Screenshot|Windows[^\n]*立即截图/i)
  for (const token of ['macOS  /  Windows', '图为 macOS 界面', 'Shown on macOS', 'Win+Shift+S', 'Ctrl+C', 'File Explorer', '资源管理器']) {
    assert.ok(drawing.includes(token), token)
  }
  for (const lang of ['zh', 'en']) {
    for (const key of ['enable_label', 'screenshot_button', 'multi_file_label', 'settings']) {
      const label = messages[lang].fields[key]
      assert.ok(drawing.includes(label), label)
    }
  }
  assert.match(drawing, /Finder/)
  assert.match(drawing, /Cmd\+C/)
})

test('each language discloses background access and includes separate release notes', () => {
  const en = section('English long description')
  const zh = section('中文长描述')
  assert.match(en, /clipboard in the background/)
  assert.match(en, /Screen Recording/)
  assert.match(en, /source path/)
  assert.match(zh, /后台读取剪贴板/)
  assert.match(zh, /录屏权限/)
  assert.match(zh, /来源路径/)
  assert.match(section('中文更新日志'), /同步资源库/)
  assert.match(section('English changelog'), /library version/)
  for (const command of ['stat', 'osascript', 'screencapture']) assert.ok(form.includes(command))
})

test('both covers and the shared icon have the expected dimensions and are linked in the listing', () => {
  const images = [
    ['logo.png', 512, 512],
    ['assets/plugin-center/cover-1800x1200.png', 1800, 1200],
    ['assets/plugin-center/cover-en-1800x1200.png', 1800, 1200],
  ]
  const seen = new Set()
  for (const [name, w, h] of images) {
    assert.ok(form.includes('../' + name))
    const png = fs.readFileSync(path.join(__dirname, '..', name))
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [w, h])
    seen.add(require('node:crypto').createHash('sha256').update(png).digest('hex'))
  }
  assert.equal(seen.size, images.length)
})

test('review notes and privacy text are ready in both languages and mention the actual system tools', () => {
  function copy(title) {
    const parts = form.split('## ' + title + '\n')
    assert.equal(parts.length, 2, title)
    return parts[1].split('\n##')[0]
  }
  for (const [title, facts] of [
    ['中文隐私说明', ['后台读取剪贴板', '主机名', '来源路径', '录屏权限']],
    ['Privacy Policy', ['clipboard in the background', 'computer name', 'source path', 'Screen Recording']],
    ['给审核人员的备注', [messages.zh.fields.enable_label, messages.zh.fields.screenshot_button, '两张图']],
    ['Notes for reviewers', [messages.en.fields.enable_label, messages.en.fields.screenshot_button, 'two images']],
  ]) {
    const text = copy(title)
    for (const fact of [...facts, 'screencapture', 'osascript', 'stat', 'Windows PowerShell']) assert.ok(text.includes(fact), title + ' ' + fact)
  }
  for (const [name, lang] of [['中文长描述', 'zh'], ['English long description', 'en']]) {
    for (const key of ['folder_label', 'multi_file_label']) {
      assert.ok(section(name).includes(messages[lang].fields[key]), key)
    }
  }
})

test('the two views have one folder picker, keyboard navigation and matching localized labels', () => {
  const html = read('index.html')
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(x => x[1])
  assert.equal(new Set(ids).size, ids.length)
  for (const [, value] of html.matchAll(/ (?:aria-labelledby|aria-describedby|aria-controls|for)="([^"]+)"/g)) {
    for (const id of value.split(' ')) assert.ok(ids.includes(id), id)
  }
  const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map(x => x[1])
  for (const locale of Object.values(messages)) {
    for (const key of keys) assert.ok(locale.fields[key], key)
  }
  assert.equal((html.match(/<select\b/g) || []).length, 1)
  const home = html.split('<main id="cw-home">')[1].split('</main>')[0]
  const prefs = html.split('id="cw-preferences" hidden>')[1].split('</main>')[0]
  for (const id of ['folder', 'enabled', 'screenshot', 'confirm', 'recent']) {
    assert.ok(home.includes('id="cw-' + id + '"'), id)
    assert.ok(!prefs.includes('id="cw-' + id + '"'), id)
  }
  for (const id of ['tags', 'interval', 'notify', 'name-template', 'multi-file', 'mixed', 'reset-index']) {
    assert.ok(prefs.includes('id="cw-' + id + '"'), id)
    assert.ok(!home.includes('id="cw-' + id + '"'), id)
  }
  assert.match(html, /<button [^>]*id="cw-settings"/)
  assert.match(html, /<button [^>]*id="cw-back"/)
  assert.match(read('js/ui.js'), /e\.key !== 'Escape' \|\| e\.isComposing/)
  assert.doesNotMatch(read('js/ui.js'), /innerHTML|outerHTML|\.filePath|thumbnailPath|require\(['"]fs['"]\)/)
})

test('both packages and the review material have retired the old routing controls', () => {
  const { renderBundle, renderReleaseBundle } = require('../build/bundle')
  for (const text of [read('index.html'), readme, form, read('docs/windows-test-readme.md'),
    read('build/store-assets.swift'), renderBundle('mac'), renderBundle('win'), renderReleaseBundle()]) {
    assert.doesNotMatch(text, /cw-route-|cw-routing|updateRouteFolder|resolveTargetFolder|routing_section|route by source|截图按钮保存到|按来源分别|把截图单独归档|高级设置|Advanced settings/i)
  }
  for (const [language, headings] of [
    ['zh', ['中文长描述', '中文更新日志']], ['en', ['English long description', 'English changelog']],
  ]) {
    const labels = messages[language].fields
    for (const heading of headings) {
      const body = section(heading)
      assert.ok(body.includes(labels.settings))
      assert.match(body, language === 'zh' ? /确认/ : /confirm/i)
    }
  }
})

test('the store and Windows test instructions display the release version', () => {
  const heading = name => read(name).split('\n')[0]
  for (const name of ['assets/plugin-center/README.md', 'docs/plugin-center-submission.md',
    'docs/windows-test-readme.md']) {
    const versions = heading(name).match(/\b\d+\.\d+\.\d+\b/g)
    assert.deepEqual(versions, [manifest.version], name)
  }
  assert.equal(form.split('\n').filter(line => line.startsWith('| Version |')).length, 1)
})
