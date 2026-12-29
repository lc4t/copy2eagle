'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.resolve(__dirname, '..')
const { renderBundle, renderReleaseBundle, checkBundle, checkReleaseBundle } = require('../build/bundle')

test('exported builder is side-effect free and rejects unknown targets', () => {
  assert.equal(typeof renderBundle, 'function')
  for (const invalid of [undefined, 'all', 'win32', 'darwin', '../mac']) {
    assert.throws(() => renderBundle(invalid), /target/i)
  }
  for (const target of ['mac', 'win']) {
    const source = renderBundle(target)
    assert.equal(renderBundle(target), source)
    assert.doesNotThrow(() => new vm.Script(source))
    assert.doesNotMatch(source, /require\(['"]\.\//)
    assert.doesNotThrow(() => checkBundle(source, target))
  }
})

test('Mac runtime contains only Mac system integrations and no test helper or debug switch', () => {
  const src = renderBundle('mac')
  assert.doesNotMatch(src, /PowerShell|win32|windows|Win\+Shift|Ctrl\+C|CF_HDROP|FileDrop|CW_WIN_TRACE|traceWin|user32|Add-Type|\.dll|\bspawn\b|GetClipboardSequenceNumber|monitor-ready|\[cw-win\]/i)
  for (const command of ['/usr/bin/osascript', '/usr/bin/stat', '/usr/sbin/screencapture']) assert.ok(src.includes(command))
  assert.match(src, /NSPasteboard/)
  assert.match(src, /SF_DATALESS/)
  assert.throws(() => checkBundle(src + '\n// powershell.exe', 'mac'))
  assert.throws(() => checkBundle(src, 'win'))
})

test('Windows runtime includes the actual signal and file list paths without Apple commands', () => {
  const src = renderBundle('win')
  assert.match(src, /GetClipboardSequenceNumber/)
  assert.match(src, /Get-Clipboard -Format FileDropList/)
  assert.match(src, /Win\+Shift\+S/)
  assert.match(src, /CW_WIN_TRACE/)
  assert.doesNotMatch(src, /\/usr\/(s?bin)\/|osascript|screencapture|NSPasteboard|SF_DATALESS|Cmd\+C|Finder|macOS|darwin/i)
  assert.throws(() => checkBundle(src + '\n// osascript', 'win'))
  assert.throws(() => checkBundle(src, 'mac'))
})

test('wrong host is rejected before loading any system integration or registering callbacks', () => {
  for (const [target, mismatch] of [['mac', 'win32'], ['win', 'darwin'], ['mac', 'linux'], ['win', 'linux']]) {
    const calls = []
    const require = key => {
      calls.push(key)
      assert.equal(key, 'os')
      return { platform: () => mismatch }
    }
    vm.runInNewContext(renderBundle(target), { require })
    assert.deepEqual(calls, ['os'])
  }
})

test('one release script contains one shared entry, both guarded adapters, no diagnostic switches', () => {
  const source = renderReleaseBundle()
  assert.doesNotThrow(() => new vm.Script(source))
  assert.equal(source, renderReleaseBundle())
  assert.doesNotThrow(() => checkReleaseBundle(source))
  for (const key of ['lib/instance', 'lib/library', 'lib/poll', 'lib/config', 'lib/import', 'lib/macos', 'lib/windows']) {
    assert.equal(source.split("__cw_modules['" + key + "'] =").length, 2, key)
  }
  for (const entry of ['plugin.js (entry)', 'ui.js (entry)']) assert.equal(source.split(entry).length, 2)
  assert.doesNotMatch(source, /CW_WIN_TRACE|\[cw-win\]|traceWin|require\(['"]\.\//)
  for (const command of ['/usr/bin/osascript', '/usr/bin/stat', '/usr/sbin/screencapture', 'powershell.exe',
    'GetClipboardSequenceNumber', 'Get-Clipboard -Format FileDropList']) {
    assert.ok(source.includes(command), command)
    assert.throws(() => checkReleaseBundle(source.split(command).join('removed')))
  }
  assert.throws(() => checkReleaseBundle(source + '\n// CW_WIN_TRACE'))
  for (const target of ['mac', 'win']) assert.throws(() => checkReleaseBundle(renderBundle(target)))
})

test('other hosts never initialize the release, even with a Windows environment override', () => {
  for (const name of ['linux', 'win', 'mac', '', 'constructor', undefined]) {
    const calls = []
    vm.runInNewContext(renderReleaseBundle(), {
      require(key) { calls.push(key); return { platform: () => name } },
      process: { env: { CW_WIN_TRACE: '1' } },
    })
    assert.deepEqual(calls, ['os'])
  }
})

// 直接执行交给 Eagle 的代码。这里不加载源码模块，避免动态分发掩盖漏打包的依赖。
for (const [target, release] of [['mac', false], ['win', false], ['mac', true], ['win', true]]) {
  test((release ? 'shared release on ' : '') + target + ' bundle starts, ignores old content, saves once, and stops in the correct host', async () => {
    const isMac = target === 'mac'
    const hostPath = isMac ? path.posix : path.win32
    const tmp = isMac ? '/tmp/demo' : 'C:\\demo'
    const changes = []
    const timers = new Set()
    const hooks = {}
    const storage = new Map()
    const scratch = new Map()
    const errors = []
    const folders = [{ id: 'inbox', name: 'Inbox' }]
    let child
    let serial = 1
    const png = fs.readFileSync(path.join(root, 'logo.png'))
    const addTimer = repeat => (fn, ms) => {
      if (!repeat && !ms) return setImmediate(fn)
      const timer = { fn, ms, repeat }
      timers.add(timer)
      return timer
    }
    const clear = timer => timers.delete(timer)
    const modules = {
      path: hostPath,
      os: { platform: () => isMac ? 'darwin' : 'win32', hostname: () => 'fixture', tmpdir: () => tmp },
      fs: { promises: {
        async mkdir(dir) { assert.equal(dir, hostPath.join(tmp, 'eagle-cw')) },
        async writeFile(file, data, options) {
          assert.equal(options.flag, 'wx')
          assert.equal(options.mode, 0o600)
          scratch.set(file, data)
        },
        async unlink(file) { assert.ok(scratch.delete(file)) },
      } },
      child_process: {
        execFile(file, args, opts, callback) {
          assert.equal(isMac, true)
          assert.equal(file, '/usr/bin/osascript')
          assert.match(args.at(-1), /changeCount/)
          callback(null, String(serial))
        },
        spawn(command, args, opts) {
          assert.equal(isMac, false)
          assert.ok(!child)
          assert.match(command, /System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/)
          assert.equal(opts.windowsHide, true)
          assert.doesNotMatch(args.at(-1), /GetClipboardData|FileDropList|Get-Clipboard|ReadAllBytes/)
          const { EventEmitter } = require('node:events')
          child = Object.assign(new EventEmitter(), {
            exitCode: null, stdout: new EventEmitter(), stdin: new EventEmitter(),
            kill() { this.killed = true },
          })
          child.stdin.end = () => { child.closed = true }
          queueMicrotask(() => child.stdout.emit('data', Buffer.from(serial + ':1\r\n')))
          return child
        },
      },
    }
    const context = {
      window: {}, document: { readyState: 'loading', addEventListener() {} }, Buffer,
      navigator: { language: 'zh-CN' },
      process: { env: new Proxy({}, { get(_, key) {
        if (isMac || (release && key === 'CW_WIN_TRACE')) throw Error('unexpected environment access: ' + key)
        return undefined
      } }) },
      require(name) { assert.ok(Object.hasOwn(modules, name), name); return modules[name] },
      localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
      setTimeout: addTimer(false), setInterval: addTimer(true), clearTimeout: clear, clearInterval: clear,
      eagle: {
        log: { info() {}, error: e => errors.push(e), warn: e => errors.push(e) },
        app: { version: '4.0.0', theme: 'DARK' },
        onPluginCreate: f => { hooks.create = f }, onPluginShow() {}, onLibraryChanged() {},
        onPluginBeforeExit: f => { hooks.stop = f }, onPluginHide: f => { hooks.hide = f },
        library: { path: hostPath.join(tmp, 'Test.library'), info: async () => ({ folders, applicationVersion: '4.0.0' }) },
        folder: { getAll: async () => folders },
        clipboard: { has: f => isMac && f === 'image/png',
          readImage: () => ({ isEmpty: () => false, toPNG: () => png, getSize: () => ({ width: 512, height: 512 }) }) },
        item: { get: async () => [], async addFromPath(file, options) {
          assert.deepEqual(scratch.get(file), png)
          changes.push(...options.folders)
          return 'saved'
        } },
      },
    }
    const script = release ? renderReleaseBundle() : renderBundle(target)
    let adapters = 0
    // 观察工厂实际运行次数，加载异平台代码即失败。再运行原样脚本核对主路径。
    if (release) {
      const probe = script.replace(/__cw_modules\['lib\/(windows|macos)'\] =/g, (m, k) => "observe('" + k + "'); " + m)
      const observed = {}
      try {
        vm.runInNewContext(probe, { ...context, window: {}, observe(k) { adapters++; observed[k] = true } })
        assert.equal(adapters, 1)
        assert.deepEqual(Object.keys(observed), [isMac ? 'macos' : 'windows'])
      } finally {
        for (const key of Object.keys(hooks)) delete hooks[key]
      }
    }
    vm.runInNewContext(script, context, { timeout: 3000 })
    const watcher = context.window.ClipboardWatcher
    context.window.ClipboardWatcherUI.render = () => {}
    await hooks.create()
    assert.equal(!!hooks.hide, !isMac && !release)
    assert.equal(watcher.getSnapshot().captureSupported, isMac)
    assert.equal(watcher.state.config.enabled, false)
    assert.equal(child, undefined, 'no helper before opting in')
    assert.equal(watcher.getSnapshot().platform, isMac ? 'darwin' : 'win32')
    await watcher.selectFolder('inbox')
    watcher.saveConfig({ notifyOnImport: false })
    await watcher.enableWatcher()
    const tick = async () => {
      const oneshot = [...timers].filter(t => !t.repeat)
      assert.equal([...timers].filter(t => t.repeat).length, 2)
      assert.equal(oneshot.filter(t => t.ms === 12000).length, isMac ? 0 : 1)
      const polls = oneshot.filter(t => t.ms !== 12000)
      assert.equal(polls.length, 1)
      assert.ok([180, 1000, 5000].includes(polls[0].ms))
      timers.delete(polls[0])
      await polls[0].fn()
    }
    await tick()
    assert.deepEqual(changes, [])
    serial++
    if (!isMac) child.stdout.emit('data', Buffer.from(serial + ':1\r\n'))
    await tick()
    await tick()
    assert.deepEqual(changes, ['inbox'])
    assert.equal(scratch.size, 0)
    watcher.disableWatcher()
    hooks.stop()
    assert.equal(timers.size, 0)
    assert.equal(storage.has('clipboardWatcher.lease.v2'), false)
    if (isMac) assert.equal(child, undefined)
    else assert.ok(child.killed && child.closed)
    assert.deepEqual(errors, [])
  })
}
