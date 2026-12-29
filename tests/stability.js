'use strict'

// 每项独立加载真实模块。只替换 Eagle 边界、系统剪贴板和定时器，不访问个人图库。
const { test, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const child = require('node:child_process')

const root = path.resolve(__dirname, '..')
const png = fs.readFileSync(path.join(root, 'logo.png'))
const reference = fs.readFileSync(path.join(root, 'assets/plugin-center/source/cover-background.png'))
const tick = () => new Promise(resolve => setImmediate(resolve))
const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

function metadata(buffer, id = 'png') {
  return { id, ext: 'png', size: buffer.length, width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

function fakeTimers(t) {
  // 手动触发单个计时器，能精确断言退避期间没有并行的普通轮询。
  let now = Date.now()
  const timers = new Set()
  const add = repeat => (fn, ms) => {
    const timer = { fn, ms, repeat }
    timers.add(timer)
    return timer
  }
  const restore = [global.setTimeout, global.clearTimeout, global.setInterval, global.clearInterval, Date.now]
  global.setTimeout = add(false)
  global.setInterval = add(true)
  global.clearTimeout = global.clearInterval = timer => timers.delete(timer)
  Date.now = () => now
  t.after(() => {
    ;[global.setTimeout, global.clearTimeout, global.setInterval, global.clearInterval, Date.now] = restore
  })
  const delays = () => [...timers].filter(t => !t.repeat).map(t => t.ms)
  return {
    advance(ms) { now += ms },
    delays,
    intervals: () => [...timers].filter(t => t.repeat).map(t => t.ms).sort((a, b) => a - b),
    repeat(ms) {
      const timer = [...timers].find(t => t.repeat && t.ms === ms)
      assert.ok(timer, 'Missing interval ' + ms)
      now += ms
      return timer.fn()
    },
    fire(ms) {
      const timer = [...timers].find(t => !t.repeat && t.ms === ms)
      assert.ok(timer, `Missing timer ${ms} in ${delays()}`)
      now += ms
      timers.delete(timer)
      return timer.fn()
    },
  }
}

let hooks
afterEach(() => {
  hooks?.exit?.()
  hooks = null
})

function setup(t, config = {}, overrides = {}) {
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(path.join(root, 'js') + path.sep)) delete require.cache[key]
  }
  const storage = new Map([['clipboardWatcher', JSON.stringify({
    enabled: true, folderId: 'main', notifyOnImport: false, tags: '', ...config,
  })]])
  global.localStorage = {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: k => storage.delete(k),
  }
  global.window = {}
  hooks = {}
  const data = {
    version: '4.0.0',
    folders: [{ id: 'main', name: 'Main', children: [{ id: 'clips', name: 'Clips' }] },
      { id: 'shots', name: 'Shots' }, { id: 'files', name: 'Files' }],
    buffer: null, count: 1, files: [], items: {}, flags: 0,
    copy(buffer) { this.buffer = buffer; this.files = []; this.count++ },
  }
  const calls = { reads: 0, checks: 0, indexed: [], writes: [], notifications: [], warnings: [], stats: [] }
  global.eagle = {
    log: { info() {}, warn: s => calls.warnings.push(s), error: s => calls.warnings.push(s) },
    app: { version: '4.0.0', theme: 'DARK' },
    library: {
      path: '/fixtures/A.library',
      async info() {
        calls.checks++
        return { path: this.path, applicationVersion: data.version, folders: data.folders }
      },
    },
    clipboard: {
      has(format) {
        calls.reads++
        return format === 'public.file-url' ? !!data.files.length : format === 'image/png' && !!data.buffer
      },
      readImage() {
        const buffer = data.buffer
        return { isEmpty: () => !buffer, toPNG: () => buffer, getSize: () => metadata(buffer) }
      },
    },
    folder: { getAll: async () => data.folders },
    item: {
      async get({ folders: [id] }) {
        calls.indexed.push(id)
        return data.items[id] || []
      },
      async addFromPath(file, options) {
        calls.writes.push({ file, options })
        return 'item-' + calls.writes.length
      },
    },
    notification: { show: n => calls.notifications.push(n) },
    onPluginCreate(fn) { hooks.create = fn },
    onPluginBeforeExit(fn) { hooks.exit = fn },
    onPluginShow(fn) { hooks.show = fn },
    onPluginHide(fn) { hooks.hide = fn },
    onLibraryChanged(fn) { hooks.changed = fn },
  }
  const originalPlatform = os.platform
  const originalExec = child.execFile
  const originalSpawn = child.spawn
  child.spawn = overrides.spawn || (() => { throw Error('No system monitor in the mock host') })
  os.platform = () => overrides.platform || 'darwin'
  child.execFile = (cmd, args, options, cb) => {
    if (overrides.exec) return overrides.exec(cmd, args, options, cb, data)
    if (cmd === '/usr/bin/stat') {
      calls.stats.push(args.at(-1))
      assert.deepEqual(args.slice(0, 2), ['-f', '%p %f %b %z'])
      return cb(null, `100644 ${data.flags} 8 1024`)
    }
    assert.equal(cmd, '/usr/bin/osascript')
    assert.ok(options.timeout > 0)
    return cb(null, args.at(-1).includes('pasteboardItems')
      ? JSON.stringify({ count: String(data.count), files: data.files }) : String(data.count))
  }
  t.after(() => {
    os.platform = originalPlatform
    child.execFile = originalExec
    child.spawn = originalSpawn
  })
  // os.platform() 只影响业务分支。Windows 的原生 path.normalize 仍会把
  // /fixtures/Mobile Documents/ 变成反斜杠，导致模拟的云盘检查根本没执行。
  // 只对库路径模块使用 POSIX 语义，真实临时文件和测试素材仍使用宿主路径。
  require('../js/lib/files')
  const savedPath = require.cache.path
  try {
    if (os.platform() === 'darwin' && process.platform === 'win32') {
      require.cache.path = { loaded: true, exports: path.posix }
    }
    require('../js/lib/library')
  } finally {
    if (savedPath) require.cache.path = savedPath
    else delete require.cache.path
  }
  require('../js/plugin')
  const ui = window.ClipboardWatcher
  const { state } = ui
  const { runPoll, stopPolling, startPolling } = require('../js/lib/poll')
  const { ERROR_CODES: codes } = require('../js/lib/constants')
  return { storage, calls, data, ui, state, runPoll, startPolling, stopPolling, codes, hooks }
}

// 仅替换子进程管道。沿用真实的解帧、计时器、租约、剪贴板和导入状态机。
function windowsMonitor(initial = '1:0\r\n') {
  const { EventEmitter } = require('node:events')
  const children = []
  return {
    children,
    spawn(exe, args, options) {
      const proc = new EventEmitter()
      Object.assign(proc, {
        exe, args, options, exitCode: null, killed: false,
        stdout: new EventEmitter(), stdin: new EventEmitter(),
        kill() { this.killed = true; this.emit('exit', null) },
        send(text) { this.stdout.emit('data', Buffer.from(text)) },
      })
      proc.stdin.end = () => {}
      children.push(proc)
      if (initial) queueMicrotask(() => proc.send(initial))
      return proc
    },
  }
}

test('Windows wakes from idle, merges format updates and cancels the helper on stop', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor('1:1\r\n')
  const { data, calls, ui, state } = setup(t, {}, { platform: 'win32', spawn })
  data.copy(png)
  await hooks.create()
  const proc = children[0]
  assert.match(proc.exe, /\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i)
  assert.equal(proc.options.windowsHide, true)
  assert.match(proc.args.at(-1), /GetClipboardSequenceNumber/)
  assert.doesNotMatch(proc.args.at(-1), /GetClipboardData|Get-Clipboard|ReadImage|ReadText/i)
  for (let i = 0; i < 3; i++) await clock.fire(1000)
  assert.equal(calls.reads + calls.writes.length, 0)
  assert.ok(clock.delays().includes(5000))
  proc.send('1:1\r\n')
  assert.ok(clock.delays().includes(5000))
  data.copy(reference)
  proc.send('2:')
  proc.send('1\r\n3:1\r\n')
  assert.deepEqual(clock.delays().sort((a, b) => a - b), [180, 12000])
  await clock.fire(180)
  assert.equal(calls.writes.length, 1)
  assert.equal(state.runtimeStatus, 'running')
  data.copy(png)
  proc.send('4:1\n')
  await clock.fire(180)
  assert.equal(calls.writes.length, 2)
  ui.disableWatcher()
  assert.ok(proc.killed)
  proc.send('5:1\n')
  assert.deepEqual(clock.delays(), [])
  assert.equal(children.length, 1)
})

test('Windows file-drop flag works without named probes and does not poll PowerShell for stationary files', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor('8:2\n')
  let reads = 0
  const { data, ui, calls, runPoll } = setup(t, { folderId: 'files' }, {
    platform: 'win32', spawn,
    exec(cmd, args, opts, cb) {
      reads++
      cb(null, data.files.join('\r\n'))
    },
  })
  eagle.clipboard.has = () => false
  data.files = [path.join(root, 'logo.png'), path.join(root, 'assets/plugin-center/source/cover-background.png')]
  await hooks.create()
  children[0].send('9:2\n')
  await clock.fire(180)
  await ui.saveConfig({ importMultipleFiles: true })
  await runPoll()
  assert.equal(reads + calls.writes.length, 0)
  children[0].send('10:2\n')
  await clock.fire(180)
  for (let i = 0; i < 10; i++) await runPoll()
  assert.equal(reads, 1)
  assert.deepEqual(calls.writes.map(w => w.file), data.files)
  assert.deepEqual(calls.writes.map(w => w.options.folders), [['files'], ['files']])
  children[0].send('11:2\n')
  await clock.fire(180)
  assert.equal(calls.writes.length, 2)
})

test('Windows delayed render retries an empty image and processes a new event after a slow receipt', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor()
  const { data, calls, runPoll } = setup(t, {}, { platform: 'win32', spawn })
  const started = deferred()
  const finish = deferred()
  const add = eagle.item.addFromPath
  eagle.item.addFromPath = async (...args) => {
    const result = await add(...args)
    started.resolve()
    await finish.promise
    return result
  }
  await hooks.create()
  const proc = children[0]
  proc.send('2:1\n')
  await clock.fire(180)
  assert.equal(calls.writes.length, 0)
  data.copy(png)
  const pending = clock.fire(180)
  await started.promise
  data.copy(reference)
  proc.send('3:1\n')
  await runPoll()
  assert.equal(calls.writes.length, 1)
  finish.resolve()
  await pending
  await clock.fire(180)
  assert.equal(calls.writes.length, 2)
})

test('Windows monitor failure ignores pending content, then falls back at the selected interval', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor('7:1\n')
  const { data, state, calls, ui } = setup(t, { intervalMs: 500 }, { platform: 'win32', spawn })
  data.copy(png)
  await hooks.create()
  children[0].send('not-a-frame-with-private-data\n')
  await clock.fire(180)
  for (let i = 0; i < 6; i++) await clock.fire(500)
  assert.ok(children[0].killed)
  assert.equal(calls.writes.length, 0)
  assert.equal(state.runtimeStatus, 'running')
  assert.ok(calls.warnings.every(w => !w.includes('private-data')))
  data.copy(reference)
  await clock.fire(500)
  assert.equal(calls.writes.length, 1)
  assert.equal(children.length, 1)
  ui.disableWatcher()
  assert.deepEqual(clock.delays(), [])
})

test('Windows startup timeout and loss of heartbeat return to bounded polling', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor('')
  const { ui, data, calls, state } = setup(t, {}, { platform: 'win32', spawn })
  data.copy(png)
  const creating = hooks.create()
  await tick()
  await clock.fire(3500)
  await creating
  assert.ok(children[0].killed)
  assert.equal(state.runtimeStatus, 'running')
  assert.equal(calls.writes.length, 0)
  ui.disableWatcher()
  const enabling = ui.enableWatcher()
  await tick()
  children[1].send('7:1\n')
  await enabling
  await clock.fire(12000)
  assert.ok(children[1].killed)
  ui.disableWatcher()
  assert.deepEqual(clock.delays(), [])
})

test('Windows never monitors as a contender and discards stale output from a previous owner', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor()
  const { ui, storage, calls, runPoll } = setup(t, {}, { platform: 'win32', spawn })
  const key = 'clipboardWatcher.lease.v2'
  const other = JSON.stringify({ instanceId: 'other', ts: Date.now(), version: require('../manifest.json').version })
  storage.set(key, other)
  await hooks.create()
  assert.equal(children.length, 0)
  storage.delete(key)
  await runPoll()
  await runPoll()
  assert.equal(children.length, 1)
  storage.set(key, other)
  await runPoll()
  assert.ok(children[0].killed)
  children[0].send('2:1\n')
  assert.ok(!clock.delays().includes(180))
  ui.disableWatcher()
  assert.equal(calls.writes.length, 0)
  assert.deepEqual(clock.delays(), [])
})

test('Windows disable resolves a pending startup without reviving polling', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor('')
  const { ui, state, calls } = setup(t, {}, { platform: 'win32', spawn })
  const creating = hooks.create()
  await tick()
  assert.equal(children.length, 1)
  ui.disableWatcher()
  await creating
  children[0].send('5:1\n')
  assert.ok(children[0].killed)
  assert.equal(state.config.enabled, false)
  assert.equal(calls.reads + calls.writes.length, 0)
  assert.deepEqual(clock.delays(), [])
})

test('Windows import errors keep the diagnostic code and stack location without paths or clipboard data', async t => {
  const { calls } = setup(t, {}, { platform: 'win32' })
  const { errorDetail, trace: traceWin } = require('../js/lib/utils')
  const err = Object.assign(new Error('clipboard-private'), { code: 'EACCES' })
  err.stack = 'Error: clipboard-private\n at save (C:\\private-folder\\bundle.js:812:12)'
  assert.equal(errorDetail(err, err.stack), 'EACCES bundle.js:812:12')
  const original = process.env.CW_WIN_TRACE
  t.after(() => {
    if (original === undefined) delete process.env.CW_WIN_TRACE
    else process.env.CW_WIN_TRACE = original
  })
  eagle.log.info = line => calls.warnings.push(line)
  process.env.CW_WIN_TRACE = '0'
  traceWin('tick', { owned: true })
  assert.equal(calls.warnings.length, 0)
  process.env.CW_WIN_TRACE = '1'
  traceWin('tick', { owned: true, path: 'private-folder', data: Buffer.from('clipboard-private') })
  assert.match(calls.warnings[0], /"owned":true/)
  assert.doesNotMatch(calls.warnings[0], /private|path|data/)
})

test('Windows allow requires a real new sequence after the debounce window', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor()
  const { data, calls, runPoll } = setup(t, { duplicateStrategy: 'allow' }, { platform: 'win32', spawn })
  await hooks.create()
  data.copy(png)
  children[0].send('2:1\n')
  await clock.fire(180)
  children[0].send('3:1\n')
  await clock.fire(180)
  for (let i = 0; i < 6; i++) {
    clock.advance(6000)
    await runPoll()
  }
  assert.equal(calls.writes.length, 1)
  children[0].send('4:1\n')
  await clock.fire(180)
  assert.equal(calls.writes.length, 2)
})

test('Windows Explorer shell formats import files only after opt-in, with no startup replay', async t => {
  const a = path.join(root, 'logo.png')
  const b = path.join(root, 'assets/plugin-center/source/cover-background.png')
  let batches = 0
  const { ui, data, calls, runPoll } = setup(t, { folderId: 'files' }, {
    platform: 'win32',
    exec(cmd, args, options, cb) {
      assert.equal(cmd, path.win32.join(process.env.SystemRoot || 'C:\\Windows',
        'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'))
      assert.ok(options.windowsHide)
      batches++
      cb(null, data.files.join('\r\n'))
    },
  })
  let format = 'Shell IDList Array'
  eagle.clipboard.has = type => data.files.length > 0 && type === format
  data.files = [a]
  await hooks.create()
  await runPoll()
  assert.equal(batches, 0)
  assert.equal(calls.writes.length, 0)
  await ui.saveConfig({ importMultipleFiles: true })
  await runPoll()
  assert.ok(batches > 0)
  assert.equal(calls.writes.length, 0)
  data.files = [a, b]
  await runPoll()
  assert.deepEqual(calls.writes.map(w => w.file), [a, b])
  assert.ok(calls.writes.every(w => w.options.folders[0] === 'files'))
  format = 'FileNameW'
  data.files = [b]
  const before = batches
  await runPoll()
  assert.ok(batches > before)
  assert.equal(calls.writes.length, 2)
  await ui.saveConfig({ importMultipleFiles: false })
  const disabled = batches
  await runPoll()
  assert.equal(batches, disabled)
})

test('Windows direct bitmap wins when Explorer-style probes lie and no image type is reported', async t => {
  const { data, calls, runPoll, ui, state } = setup(t, { importMultipleFiles: true }, {
    platform: 'win32',
    exec() { throw Error('unexpected file read') },
  })
  await hooks.create()
  eagle.clipboard.has = type => type === 'FileNameW'
  data.copy(png)
  await runPoll()
  await runPoll()
  assert.equal(calls.writes.length, 1)
  assert.equal(state.runtimeStatus, 'running')
  ui.disableWatcher()
  data.copy(reference)
  await runPoll()
  await ui.enableWatcher()
  await runPoll()
  assert.equal(calls.writes.length, 1)
})

test('PNG metadata reconstructs the existing fingerprint, including short buffers', t => {
  setup(t)
  const { computeHash, pngHashFromItem } = require('../js/lib/utils')
  for (const b of [png, reference, Buffer.from('a'), Buffer.alloc(24), Buffer.alloc(1024)]) {
    const legacy = b.length + '_' + b.slice(0, 256).toString('base64').slice(0, 32)
    assert.equal(computeHash(b), legacy)
    if (b === png || b === reference) assert.equal(pngHashFromItem(metadata(b)), legacy)
  }
  assert.equal(pngHashFromItem({ ...metadata(png), width: 0 }), null)
  assert.equal(pngHashFromItem({ ...metadata(png), ext: 'jpg' }), null)
})

test('50,000 mixed library entries use zero original paths and preserve folder deduplication', async t => {
  const { calls, state, data, runPoll } = setup(t)
  let paths = 0
  data.items.main = Array.from({ length: 50000 }, (_, i) => ({
    id: 'id-' + i, width: 512, height: 512, size: i ? png.length + i : png.length,
    ext: i % 2 ? 'jpg' : 'png',
    get filePath() { paths++; throw Error('Cloud original touched') },
  }))
  data.items.main.push({ ...metadata(reference), isDeleted: true })
  await hooks.create()
  assert.equal(state.hashSetByFolder.get('main').size, 25000)
  assert.equal(state.candidatesByFolder.get('main').size, 25000)
  data.copy(png)
  await runPoll()
  await hooks.show()
  assert.equal(calls.checks, 1)
  assert.deepEqual(calls.indexed, ['main'])
  assert.equal(calls.writes.length, 0)
  assert.equal(paths, 0)
  assert.deepEqual(calls.stats, [])
  data.copy(reference)
  await runPoll()
  assert.equal(calls.writes.length, 1)
  assert.equal(state.todayCount, 1)
  assert.equal(fs.existsSync(calls.writes[0].file), false)
})

test('opening a disabled service does not query images, version or clipboard', async t => {
  const { calls, ui } = setup(t, { enabled: false })
  await hooks.create()
  await hooks.show()
  await ui.resetFolderIndex()
  assert.deepEqual(calls.indexed, [])
  assert.equal(calls.checks + calls.reads + calls.writes.length, 0)
})

test('existing clipboard contents at start, re-enable or refresh do not replay', async t => {
  const { calls, data, ui, runPoll } = setup(t)
  data.copy(png)
  await hooks.create()
  await runPoll()
  assert.equal(calls.writes.length, 0)
  data.copy(png)
  await runPoll()
  assert.equal(calls.writes.length, 1)
  ui.disableWatcher()
  data.copy(reference)
  await ui.enableWatcher()
  await ui.resetFolderIndex()
  await runPoll()
  assert.equal(calls.writes.length, 1)
  data.copy(reference)
  await runPoll()
  assert.equal(calls.writes.length, 2)
})

test('version components compare numerically and ignore trailing zeroes', t => {
  setup(t)
  const { compareVersions } = require('../js/lib/library')
  for (const [a, b, expected] of [['4.0.0', '4', 0], ['4.10', '4.9', 1], ['4.0.1', '4.0.10', -1]]) {
    assert.equal(compareVersions(a, b), expected)
  }
  for (const invalid of [undefined, '', 'older', '4..1', '4.1x', '4.1.0-beta']) {
    assert.throws(() => compareVersions('4.0.0', invalid), /LIBRARY_UNAVAILABLE/)
  }
})

for (const [reason, code, change] of [
  ['newer library', 'LIBRARY_NEWER', data => { data.version = '4.0.1' }],
  ['unknown library version', 'LIBRARY_UNAVAILABLE', data => { data.version = undefined }],
  ['missing target', 'FOLDER_MISSING', data => { data.folders = [] }],
  ['deleted nested destination', 'FOLDER_MISSING', data => { data.folders[0].children[0].isDeleted = true }],
  ['inconsistent path', 'LIBRARY_CHANGED', () => {
    eagle.library.info = async () => ({ path: '/fixtures/Other.library' })
  }],
  ['failed host read', 'LIBRARY_UNAVAILABLE', () => { eagle.library.info = async () => { throw Error('offline') } }],
]) {
  test(reason + ' blocks startup without reading clipboard, indexing or importing', async t => {
    const { calls, state, data } = setup(t, { folderId: 'clips' })
    change(data)
    await hooks.create()
    assert.equal(state.lastError, code)
    assert.equal(state.runtimeStatus, 'error')
    assert.equal(calls.reads + calls.writes.length + calls.indexed.length, 0)
  })
}

test('library compatibility is rechecked on a new write and is never polled while idle', async t => {
  const { calls, data, runPoll, state, codes } = setup(t)
  await hooks.create()
  for (let i = 0; i < 20; i++) await runPoll()
  assert.equal(calls.checks, 1)
  data.version = '5.0.0'
  data.copy(png)
  await runPoll()
  assert.equal(calls.checks, 2)
  assert.equal(calls.writes.length, 0)
  assert.equal(state.lastError, codes.LIBRARY_NEWER)
})

test('first library notification initializes once, matching event is harmless, a switch stops the watcher', async t => {
  const { state, data, calls, runPoll, storage, codes } = setup(t)
  eagle.library.path = 'undefined'
  await hooks.create()
  assert.equal(state.lastError, codes.LIBRARY_UNAVAILABLE)
  eagle.library.path = '/fixtures/A.library'
  await hooks.changed('/fixtures/A.library/')
  await hooks.changed('/fixtures/A.library')
  assert.equal(state.runtimeStatus, 'running')
  assert.deepEqual(calls.indexed, ['main'])
  data.copy(png)
  await runPoll()
  assert.ok(state.lastImport)
  eagle.library.path = '/fixtures/B.library'
  await hooks.changed()
  await runPoll()
  assert.equal(state.config.enabled, false)
  assert.equal(state.lastError, codes.LIBRARY_CHANGED)
  assert.equal(state.lastImport, null)
  assert.equal(state.hashSetByFolder.size + state.lastBackfillAt.size, 0)
  assert.equal(JSON.parse(storage.get('clipboardWatcher')).enabled, false)
  assert.equal(calls.writes.length, 1)
})

test('a contender only indexes after taking over the shared lease', async t => {
  const { state, storage, calls, runPoll } = setup(t)
  const key = 'clipboardWatcher.lease.v2'
  storage.set(key, JSON.stringify({ instanceId: 'owner', ts: Date.now(), version: '1.5.8' }))
  await hooks.create()
  await runPoll()
  assert.equal(state.lastError, 'INSTANCE_CONFLICT')
  assert.equal(calls.reads + calls.checks + calls.indexed.length, 0)
  storage.delete(key)
  await runPoll()
  await runPoll()
  assert.deepEqual(calls.indexed, ['main'])
  assert.equal(state.runtimeStatus, 'running')
  assert.equal(state.instanceConflict, null)
})

test('lease storage failure cannot grant ownership and a failed save cannot enable a watcher', async t => {
  const { state, ui, calls } = setup(t, { enabled: false })
  await hooks.create()
  const write = localStorage.setItem
  localStorage.setItem = () => { throw Error('storage disabled') }
  await assert.rejects(ui.enableWatcher(), /storage disabled/)
  assert.equal(state.config.enabled, false)
  assert.equal(state.lastError, 'CONFIG_SAVE_FAILED')
  localStorage.setItem = (k, v) => k === 'clipboardWatcher' ? write(k, v) : (() => { throw Error('quota') })()
  await ui.enableWatcher()
  assert.equal(state.lastError, 'INSTANCE_UNAVAILABLE')
  assert.equal(calls.reads + calls.checks + calls.indexed.length, 0)
})

test('overlapping folder changes cannot leave a stale folder indexed or skip the active one', async t => {
  const { ui, state, calls } = setup(t)
  await hooks.create()
  const first = deferred()
  eagle.item.get = async ({ folders: [id] }) => {
    calls.indexed.push(id)
    if (id === 'clips' && calls.indexed.length === 2) await first.promise
    return [metadata(png)]
  }
  const clips = ui.selectFolder('clips')
  await tick()
  const shots = ui.selectFolder('shots')
  first.resolve()
  await Promise.all([shots, clips])
  assert.deepEqual(calls.indexed, ['main', 'clips', 'shots'])
  assert.deepEqual([...state.hashSetByFolder.keys()], ['shots'])
  assert.deepEqual([...state.lastBackfillAt.keys()], ['shots'])
  assert.equal(state.config.folderId, 'shots')
  assert.equal(state.runtimeStatus, 'running')
})

test('backfill failure cannot publish an empty replacement or start polling', async t => {
  const { state, ui, data, calls } = setup(t)
  data.items.main = [metadata(png)]
  await hooks.create()
  const old = state.hashSetByFolder.get('main')
  const reads = calls.reads
  eagle.item.get = async () => null
  await ui.resetFolderIndex()
  assert.equal(state.hashSetByFolder.get('main'), old)
  assert.equal(state.lastError, 'BACKFILL_FAILED')
  assert.equal(calls.reads, reads)
})

test('a ten-minute Eagle import stays single, retains its temp file and releases the lease only on confirmation', async t => {
  const clock = fakeTimers(t)
  const { calls, ui, state, data, runPoll, storage } = setup(t)
  await hooks.create()
  const started = deferred()
  const finish = deferred()
  const writeFile = fs.promises.writeFile
  const creations = []
  fs.promises.writeFile = (filename, data, options) => {
    creations.push({ filename, options })
    return writeFile(filename, data, options)
  }
  t.after(() => { fs.promises.writeFile = writeFile })
  eagle.item.addFromPath = file => {
    calls.writes.push(file)
    started.resolve(file)
    return finish.promise
  }
  data.copy(png)
  const pending = runPoll()
  const file = await started.promise
  try {
    clock.fire(10000)
    assert.equal(ui.getSnapshot().waiting, true)
    assert.deepEqual(fs.readFileSync(file), png)
    assert.deepEqual(creations, [{ filename: file, options: { flag: 'wx', mode: 0o600 } }])
    // Windows 只映射只读标志，不能从 stat 反推 NTFS ACL。POSIX 继续验证落盘权限。
    if (process.platform === 'win32') {
      assert.equal(fs.statSync(file).mode & 0o600, 0o600)
      await assert.rejects(writeFile(file, Buffer.alloc(0), { flag: 'wx' }), { code: 'EEXIST' })
      assert.deepEqual(fs.readFileSync(file), png)
    } else {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600)
    }
    for (let i = 0; i < 60; i++) {
      clock.advance(10000)
      await runPoll()
    }
    assert.equal(calls.writes.length, 1)
    assert.equal(state.lifetimeCount, 0)
    ui.disableWatcher()
    assert.ok(storage.has('clipboardWatcher.lease.v2'))
    assert.equal(fs.existsSync(file), true)
  } finally {
    finish.resolve('confirmed')
    await pending
    await tick()
  }
  assert.equal(fs.existsSync(file), false)
  assert.equal(storage.has('clipboardWatcher.lease.v2'), false)
  assert.equal(state.lifetimeCount, 1)
  assert.equal(state.runtimeStatus, 'idle')
  assert.equal(ui.getSnapshot().waiting, false)
  assert.deepEqual(clock.delays(), [])
})

test('a late write from a previous library cannot enter current history', async t => {
  const { data, state, runPoll } = setup(t)
  await hooks.create()
  const started = deferred()
  const finish = deferred()
  eagle.item.addFromPath = file => {
    started.resolve(file)
    return finish.promise
  }
  data.copy(png)
  const pending = runPoll()
  const temp = await started.promise
  eagle.library.path = '/fixtures/B.library'
  await hooks.changed()
  finish.resolve('old-library-item')
  await pending
  assert.equal(state.lifetimeCount, 0)
  assert.equal(state.recentImports.length, 0)
  assert.equal(state.lastError, 'LIBRARY_CHANGED')
  assert.equal(fs.existsSync(temp), false)
})

test('disabling during a library check prevents subsequent writes', async t => {
  const { data, ui, runPoll, calls } = setup(t)
  await hooks.create()
  const pending = deferred()
  eagle.library.info = () => pending.promise
  data.copy(png)
  const action = runPoll()
  await tick()
  ui.disableWatcher()
  pending.resolve({ applicationVersion: '4.0', folders: data.folders })
  await action
  assert.equal(calls.writes.length, 0)
})

test('an unconfirmed write stops the timer without counting, retrying or retaining a temp file', async t => {
  const clock = fakeTimers(t)
  const { calls, ui, state, data } = setup(t)
  await hooks.create()
  eagle.item.addFromPath = async file => { calls.writes.push(file); return '' }
  data.copy(png)
  await clock.fire(1000)
  assert.equal(state.lastError, 'IMPORT_FAILED')
  assert.equal(state.lifetimeCount, 0)
  assert.equal(fs.existsSync(calls.writes[0]), false)
  await hooks.show()
  assert.deepEqual(clock.delays(), [])
  await ui.resetFolderIndex()
  await clock.fire(1000)
  assert.equal(calls.writes.length, 1)
})

test('a stuck read times out and cannot overwrite a successful later refresh', async t => {
  const clock = fakeTimers(t)
  const { state, ui, calls } = setup(t)
  const response = deferred()
  eagle.item.get = () => response.promise
  const startup = hooks.create()
  await tick()
  clock.fire(10000)
  assert.equal(ui.getSnapshot().waiting, true)
  clock.fire(30000)
  await startup
  assert.equal(state.lastError, 'BACKFILL_FAILED')
  assert.equal(ui.getSnapshot().waiting, false)
  assert.equal(calls.reads, 0)
  eagle.item.get = async () => [metadata(png)]
  await ui.resetFolderIndex()
  response.resolve([])
  await tick()
  assert.equal(state.hashSetByFolder.get('main').size, 1)
  assert.equal(state.runtimeStatus, 'running')
})

test('three errors create only one retry timer, and repeated restarts retire every old callback', async t => {
  const clock = fakeTimers(t)
  const { ui, state, startPolling } = setup(t)
  await hooks.create()
  const has = eagle.clipboard.has
  eagle.clipboard.has = () => { throw Error('clipboard temporarily unavailable') }
  for (let n = 0; n < 3; n++) await clock.fire(1000)
  assert.equal(ui.getSnapshot().retryRemainingSec, 5)
  assert.deepEqual(clock.delays(), [5000])
  ui.updateIntervalMs(500)
  assert.deepEqual(clock.delays(), [5000])
  eagle.clipboard.has = has
  await clock.fire(5000)
  assert.deepEqual(clock.delays(), [500])
  assert.equal(state.runtimeStatus, 'running')
  for (let i = 0; i < 10; i++) await startPolling()
  assert.deepEqual(clock.delays(), [0])
  ui.disableWatcher()
  assert.deepEqual(clock.delays(), [])
})

test('macOS sequence timeouts preserve the last copy and resume without replaying a stationary image', async t => {
  const clock = fakeTimers(t)
  let timeout = false
  const { data, calls, state, ui, runPoll } = setup(t, { duplicateStrategy: 'allow' }, {
    exec(cmd, args, options, cb, input) {
      assert.equal(cmd, '/usr/bin/osascript')
      assert.match(args.at(-1), /changeCount/)
      assert.ok(options.timeout > 0)
      if (timeout) return cb(Object.assign(Error('timed out'), { killed: true, signal: 'SIGTERM' }))
      cb(null, String(input.count))
    },
  })
  await hooks.create()
  data.copy(png)
  await clock.fire(1000)
  assert.equal(calls.writes.length, 1)
  const saved = state.observedChange
  assert.equal(saved, data.count)
  // 保持实例锁续期，让两次复制的间隔超过 30 秒。
  for (let i = 0; i < 16; i++) clock.repeat(2000)
  timeout = true
  for (let i = 0; i < 3; i++) {
    await clock.fire(1000)
    assert.equal(state.lastError, 'POLL_FAILED')
    assert.equal(state.observedChange, saved)
    assert.equal(calls.writes.length, 1)
  }
  assert.equal(ui.getSnapshot().retryRemainingSec, 5)
  assert.deepEqual(clock.delays(), [5000])
  timeout = false
  await clock.fire(5000)
  assert.equal(state.runtimeStatus, 'running')
  assert.equal(state.lastError, null)
  assert.equal(state.pollErrorCount, 0)
  assert.equal(calls.writes.length, 1)
  data.copy(reference)
  timeout = true
  await runPoll()
  assert.equal(state.observedChange, saved)
  assert.equal(calls.writes.length, 1)
  timeout = false
  await runPoll()
  assert.equal(state.runtimeStatus, 'running')
  assert.equal(state.observedChange, data.count)
  await runPoll()
  assert.equal(calls.writes.length, 2)
  assert.deepEqual(calls.writes.map(w => w.options.folders), [['main'], ['main']])
  ui.disableWatcher()
  assert.deepEqual(clock.delays(), [])
})

test('allow repeats only on a new copy after the debounce window, never on a stationary image', async t => {
  const clock = fakeTimers(t)
  const { data, calls, runPoll, ui } = setup(t, { duplicateStrategy: 'allow' })
  await hooks.create()
  data.copy(png)
  await runPoll()
  for (let i = 0; i < 12; i++) {
    clock.advance(10000)
    await runPoll()
  }
  await ui.resetFolderIndex()
  await runPoll()
  assert.equal(calls.writes.length, 1)
  data.copy(png)
  await runPoll()
  assert.equal(calls.writes.length, 2)
  data.copy(png)
  await runPoll()
  clock.advance(31000)
  await runPoll()
  assert.equal(calls.writes.length, 2)
})

test('Finder file lists preserve whitespace, validate serials and cap accepted paths at 50', async t => {
  setup(t)
  const { readFileBatch } = require('../js/lib/clipboard')
  const paths = ['/tmp/one image.png', '/tmp/a\nsecond.png', '/tmp/one image.png ']
  const read = (count, files) => readFileBatch({ execFile(cmd, args, options, cb) {
    assert.equal(cmd, '/usr/bin/osascript')
    assert.ok(options.timeout > 0)
    assert.match(args.at(-1), /pasteboardItems/)
    cb(null, JSON.stringify({ count, files }))
  } })
  assert.deepEqual(await read('1785', [...paths, 'relative.png', null]), { changeCount: 1785, paths })
  assert.equal((await read(5, Array(80).fill('/tmp/test.png'))).paths.length, 50)
  await assert.rejects(read('bad', []), /file list/)
  await assert.rejects(read(null, []), /file list/)
})

test('batch processing is serial, skips existing PNGs and avoids repeated file checks on idle polls', async t => {
  const { data, calls, runPoll, state } = setup(t, {
    importMultipleFiles: true, folderId: 'files', notifyOnImport: true,
  })
  const image = path.join(root, 'logo.png')
  const other = path.join(root, 'assets/plugin-center/source/cover-background.png')
  data.items.files = [metadata(png)]
  await hooks.create()
  data.files = [image, other, other]
  await runPoll()
  for (let n = 0; n < 6; n++) await runPoll()
  assert.equal(calls.stats.length, 3)
  assert.equal(calls.writes.length, 1)
  assert.equal(calls.writes[0].file, other)
  assert.deepEqual(calls.writes[0].options.folders, ['files'])
  assert.equal(calls.checks, 2)
  assert.equal(calls.notifications.length, 1)
  assert.equal(state.lastError, null)
  data.count++
  await runPoll()
  assert.equal(calls.stats.length, 6)
  assert.equal(calls.writes.length, 1)
  assert.equal(calls.notifications.length, 1)
  assert.equal(state.lastError, null)
})

test('cloud-only files are rejected before open, reported once and can be copied again after download', async t => {
  const { data, calls, runPoll, state } = setup(t, { importMultipleFiles: true })
  await hooks.create()
  const image = path.join(root, 'logo.png')
  data.files = [image]
  data.flags = 0x40000000
  const open = fs.promises.open
  let opened = 0
  fs.promises.open = (...args) => { opened++; return open(...args) }
  try {
    await runPoll()
    await runPoll()
  } finally {
    fs.promises.open = open
  }
  assert.equal(state.lastError, 'FILE_UNAVAILABLE')
  assert.equal(calls.stats.length, 1)
  assert.equal(calls.writes.length + opened, 0)
  data.flags = 0
  data.count++
  await runPoll()
  assert.equal(calls.writes.length, 1)
  assert.equal(state.lastError, null)
})

test('non-PNG candidates are read lazily, only by exact size, using at most 24 bytes', async t => {
  const { data, calls } = setup(t)
  const filePath = path.join(root, 'logo.png')
  const { alreadySaved } = require('../js/lib/folders')
  const { computeHash } = require('../js/lib/utils')
  data.items.main = [{ id: 'id-1', ext: 'jpg', size: png.length }]
  await hooks.create()
  const seen = []
  eagle.item.getById = async id => {
    seen.push(id)
    return { id, filePath, folders: ['main'], size: png.length }
  }
  assert.equal(await alreadySaved('main', 'none', 101, () => true), false)
  assert.equal(seen.length + calls.stats.length, 0)
  const open = fs.promises.open
  const lengths = []
  fs.promises.open = async (...args) => {
    const handle = await open(...args)
    const read = handle.read.bind(handle)
    handle.read = (...args) => { lengths.push(args[2]); return read(...args) }
    return handle
  }
  try {
    for (let i = 0; i < 2; i++) assert.ok(await alreadySaved('main', computeHash(png), png.length, () => true))
  } finally {
    fs.promises.open = open
  }
  assert.deepEqual(seen, ['id-1'])
  assert.deepEqual(lengths, [24])
})

test('a cancelled screenshot cannot mark the next ordinary copy or issue parallel screenshot commands', async t => {
  let take
  const { data, ui, runPoll, calls, state } = setup(t, { folderIdScreenshot: 'main' }, {
    exec(cmd, args, opts, callback, data) {
      if (cmd === '/usr/bin/osascript') return callback(null, String(data.count))
      assert.equal(cmd, '/usr/sbin/screencapture')
      assert.deepEqual(args, ['-ic'])
      assert.ok(opts.timeout >= 30000)
      take = callback
      return { kill: () => callback(Error('cancelled')) }
    },
  })
  await hooks.create()
  const capture = ui.triggerScreenshot()
  await tick()
  assert.equal(await ui.triggerScreenshot(), false)
  take(null)
  assert.equal(await capture, false)
  data.copy(png)
  await runPoll()
  assert.deepEqual(calls.writes[0].options.folders, ['main'])
  const second = ui.triggerScreenshot()
  await tick()
  ui.disableWatcher()
  assert.equal(await second, false)
  assert.equal(state.capturing, false)
  assert.equal(state.lastScreenshotAt, 0)
})

test('successful selection wakes the same poller and only the first image is labeled as a screenshot in the shared folder', async t => {
  const clock = fakeTimers(t)
  const { ui, state, calls, data, runPoll } = setup(t, { folderIdScreenshot: 'main' }, {
    exec(cmd, args, opts, callback, data) {
      if (cmd === '/usr/bin/osascript') return callback(null, String(data.count))
      data.copy(reference)
      callback(null)
    },
  })
  await hooks.create()
  assert.equal(await ui.triggerScreenshot(), true)
  assert.equal(state.lastImport.source, 'screenshot')
  assert.deepEqual(calls.writes[0].options.folders, ['main'])
  assert.match(calls.writes[0].options.annotation, /Screenshot/)
  data.copy(png)
  await runPoll()
  assert.deepEqual(calls.writes[1].options.folders, ['main'])
  assert.match(calls.writes[1].options.annotation, /Clipboard/)
  assert.equal(state.lastImport.source, 'clipboard')
  assert.deepEqual(clock.delays(), [1000])
})

test('a stuck local header read stops the file batch instead of queueing every remaining file', async t => {
  const clock = fakeTimers(t)
  const { data, calls, runPoll, state } = setup(t, { importMultipleFiles: true })
  await hooks.create()
  const read = deferred()
  const stat = fs.promises.lstat
  let attempts = 0
  fs.promises.lstat = () => { attempts++; return read.promise }
  try {
    data.files = Array(50).fill('/test/slow.png')
    const pending = runPoll()
    await tick()
    clock.fire(30000)
    await pending
    assert.equal(attempts, 1)
    assert.equal(state.lastError, 'FILE_UNAVAILABLE')
    assert.equal(calls.writes.length, 0)
  } finally {
    fs.promises.lstat = stat
    read.resolve({ isFile: () => false })
  }
})

test('frequent ownership checks do not rewrite storage for each image and still detect replacement', t => {
  const { state, storage } = setup(t)
  const { acquireLease } = require('../js/lib/instance')
  state.instanceId = 'testing'
  const save = localStorage.setItem
  let writes = 0
  localStorage.setItem = (k, value) => { writes++; save(k, value) }
  acquireLease(1000)
  for (let n = 1; n <= 50; n++) assert.ok(acquireLease(1000 + n).owned)
  assert.equal(writes, 2)
  storage.set('clipboardWatcher.lease.v2', JSON.stringify({ instanceId: 'replacement', ts: 1060 }))
  assert.equal(acquireLease(1070).owned, false)
  assert.equal(writes, 2)
})

test('notification rejection does not make a successful write retryable', async t => {
  const { calls, data, runPoll, state } = setup(t, { notifyOnImport: true })
  eagle.notification.show = async () => { throw Error('notification failure') }
  await hooks.create()
  data.copy(png)
  await runPoll()
  await tick()
  await runPoll()
  assert.ok(calls.warnings.some(warning => warning.includes('notification failed')))
  assert.equal(calls.writes.length, 1)
  assert.equal(state.runtimeStatus, 'running')
  assert.equal(state.lifetimeCount, 1)
})

test('daily counters survive restarts, use the local calendar and accept the legacy lifetime-only record', async t => {
  const { storage, state } = setup(t)
  const { loadStats, incrementToday } = require('../js/lib/state')
  const { shortDate } = require('../js/lib/utils')
  storage.set('clipboardWatcher.stats', JSON.stringify({ lifetimeCount: 7 }))
  await hooks.create()
  incrementToday()
  assert.equal(state.todayDate, shortDate(new Date()))
  state.todayCount = state.lifetimeCount = 0
  loadStats()
  assert.equal(state.todayCount, 1)
  assert.equal(state.lifetimeCount, 8)
  state.todayDate = '1999-01-01'
  storage.set('clipboardWatcher.stats', JSON.stringify({ lifetimeCount: 8, todayCount: 1, todayDate: state.todayDate }))
  loadStats()
  assert.equal(state.todayCount, 0)
  assert.equal(state.lifetimeCount, 8)
})

test('cloud-only library control file blocks the synchronous Eagle read and never retries on idle', async t => {
  const { data, calls, state, ui, runPoll, codes } = setup(t)
  const root = '/fixtures/Mobile Documents/com~apple~CloudDocs/Photos.library'
  eagle.library.path = root
  data.flags = 0x40000000
  await hooks.create()
  assert.equal(state.lastError, codes.LIBRARY_UNAVAILABLE)
  assert.deepEqual(calls.stats, [root + '/metadata.json'])
  assert.equal(calls.checks + calls.indexed.length + calls.reads + calls.writes.length, 0)
  data.flags = 0
  await ui.resetFolderIndex()
  assert.equal(state.runtimeStatus, 'running')
  for (let i = 0; i < 30; i++) await runPoll()
  assert.equal(calls.checks, 1)
  assert.equal(calls.stats.length, 2)
  data.flags = 0x40000000
  data.copy(png)
  await runPoll()
  assert.equal(calls.stats.length, 3)
  assert.equal(calls.checks, 1)
  assert.equal(calls.writes.length, 0)
  assert.equal(state.lastError, codes.LIBRARY_UNAVAILABLE)
})

test('a switch during the metadata status check never calls info on the next library', async t => {
  const { calls, state, codes } = setup(t, {}, {
    exec(cmd, args, options, callback) {
      assert.equal(cmd, '/usr/bin/stat')
      assert.equal(args.at(-1), '/fixtures/CloudStorage/Drive/A.library/metadata.json')
      eagle.library.path = '/fixtures/B.library'
      callback(null, '100644 0 32 14980')
    },
  })
  eagle.library.path = '/fixtures/CloudStorage/Drive/A.library'
  await hooks.create()
  assert.equal(state.lastError, codes.LIBRARY_CHANGED)
  assert.equal(calls.checks + calls.reads + calls.writes.length, 0)
})

test('enabling file or mixed input establishes a baseline without replaying old clipboard contents', async t => {
  const { ui, runPoll, data, calls } = setup(t, { importMixedContent: false })
  data.files = [path.join(root, 'logo.png')]
  await hooks.create()
  await ui.saveConfig({ importMultipleFiles: true })
  await runPoll()
  assert.equal(calls.writes.length + calls.stats.length, 0)
  data.count++
  await runPoll()
  assert.equal(calls.writes.length, 1)
  const has = eagle.clipboard.has
  eagle.clipboard.has = type => type === 'text/plain' || has(type)
  data.copy(reference)
  await runPoll()
  await ui.saveConfig({ importMixedContent: true })
  await runPoll()
  assert.equal(calls.writes.length, 1)
  data.copy(reference)
  await runPoll()
  assert.equal(calls.writes.length, 2)
  assert.deepEqual(calls.indexed, ['main'])
})

test('switching from skip to allow requires a new copy, even after 30 seconds', async t => {
  const clock = fakeTimers(t)
  const { ui, runPoll, data, calls } = setup(t)
  await hooks.create()
  data.copy(png)
  await runPoll()
  await ui.saveConfig({ duplicateStrategy: 'allow' })
  for (let i = 0; i < 4; i++) {
    clock.advance(10000)
    await runPoll()
  }
  assert.equal(calls.writes.length, 1)
  data.copy(png)
  await runPoll()
  assert.equal(calls.writes.length, 2)
})

test('baseline avoids decoding existing images, and a stationary large image stops re-encoding', async t => {
  const { data, calls, runPoll } = setup(t)
  let encodes = 0
  let decodes = 0
  eagle.clipboard.readImage = () => {
    decodes++
    return {
      isEmpty: () => false, getSize: () => ({ width: 4032, height: 3024 }),
      toPNG() { encodes++; return data.buffer },
    }
  }
  data.copy(png)
  await hooks.create()
  for (let i = 0; i < 12; i++) await runPoll()
  assert.equal(decodes + encodes + calls.writes.length, 0)
  data.copy(reference)
  for (let i = 0; i < 120; i++) await runPoll()
  assert.equal(calls.writes.length, 1)
  // 开启时剪贴板已有内容，已取变更序号，下一张大图只需编码一次。
  assert.equal(decodes, 1)
  assert.equal(encodes, 1)
  data.copy(null)
  await runPoll()
  decodes = encodes = 0
  data.copy(png)
  for (let i = 0; i < 120; i++) await runPoll()
  // 空白剪贴板开始，第一次拿到大图后才启用序号检查。
  assert.equal(decodes, 2)
  assert.equal(encodes, 2)
  assert.equal(calls.writes.length, 2)
})

// 合并检查：Windows 信号不能改变 macOS 的行为，租约变化也不能让旧实例继续监听。
test('macOS never starts Windows processes, even when the helper is called directly or an override is supplied', async t => {
  const clock = fakeTimers(t)
  const { children, spawn } = windowsMonitor()
  const commands = []
  const { ui } = setup(t, {}, { spawn, exec(cmd, args, opts, cb) {
    commands.push(cmd)
    cb(null, '')
  } })
  const { startWindowsMonitor } = require('../js/lib/windows')
  const monitor = startWindowsMonitor(() => assert.fail('Windows callback on macOS'))
  monitor?.stop()
  const { readFileBatch } = require('../js/lib/clipboard')
  await readFileBatch({ platform: 'win32' })
  assert.deepEqual([children.length, ...commands], [0])
  await hooks.create()
  await hooks.show()
  assert.deepEqual(clock.delays(), [1000])
  assert.deepEqual(clock.intervals(), [200, 2000])
  ui.disableWatcher()
  assert.deepEqual(clock.delays(), [])
  assert.deepEqual(clock.intervals(), [])
  assert.equal(children.length, 0)
  assert.equal(hooks.hide, undefined)
})

test('macOS does not inspect Windows-only diagnostics on plugin creation or clipboard reads', async t => {
  const { calls, data, runPoll, state } = setup(t)
  const read = eagle.clipboard.readImage
  let inspected = 0
  const extra = () => { inspected++; throw Error('not a published host field') }
  eagle.clipboard.readImage = () => Object.defineProperty(read(), 'then', { get: extra })
  await hooks.create(Object.defineProperty({}, 'manifest', { get: extra }))
  data.copy(png)
  await runPoll()
  assert.equal(state.runtimeStatus, 'running')
  assert.equal(inspected, 0)
  assert.equal(calls.writes.length, 1)
})

function takeOtherLease(storage) {
  storage.set('clipboardWatcher.lease.v2', JSON.stringify({ instanceId: 'another', ts: Date.now() }))
}

test('Windows checks ownership again after startup and does not mark a displaced service healthy', async t => {
  fakeTimers(t)
  const { spawn, children } = windowsMonitor('')
  const { storage, state, calls, codes } = setup(t, {}, { platform: 'win32', spawn })
  const starting = hooks.create()
  await tick()
  assert.equal(children.length, 1)
  takeOtherLease(storage)
  children[0].send('42:1\n')
  await starting
  assert.ok(children[0].killed)
  assert.equal(state.lastError, codes.INSTANCE_CONFLICT)
  assert.equal(state.runtimeStatus, 'error')
  assert.equal(calls.reads + calls.writes.length, 0)
})

test('Windows verifies ownership after takeover indexing before launching a monitor', async t => {
  fakeTimers(t)
  const { spawn, children } = windowsMonitor()
  const { storage, runPoll, state, codes } = setup(t, {}, { platform: 'win32', spawn })
  takeOtherLease(storage)
  await hooks.create()
  storage.delete('clipboardWatcher.lease.v2')
  await runPoll()
  eagle.item.get = async () => { takeOtherLease(storage); return [] }
  await runPoll()
  assert.equal(children.length, 0)
  assert.equal(state.lastError, codes.INSTANCE_CONFLICT)
})

test('Windows stops its helper on a lost pre-submit lease and ignores stale wakeups', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor()
  const { calls, storage, data, state, codes } = setup(t, {}, { platform: 'win32', spawn })
  await hooks.create()
  const info = eagle.library.info.bind(eagle.library)
  eagle.library.info = async () => { takeOtherLease(storage); return info() }
  data.copy(png)
  children[0].send('2:1\n')
  await clock.fire(180)
  assert.equal(state.lastError, codes.INSTANCE_CONFLICT)
  assert.equal(calls.writes.length, 0)
  assert.ok(children[0].killed)
  children[0].send('3:1\n')
  assert.ok(!clock.delays().includes(180))
})

test('Windows renewal stops the helper while waiting for Eagle without replaying a submitted image', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor()
  const { calls, storage, data, state, codes, ui, runPoll } = setup(t, {}, { platform: 'win32', spawn })
  const started = deferred()
  const finish = deferred()
  const add = eagle.item.addFromPath
  eagle.item.addFromPath = async (...args) => {
    const id = await add(...args)
    started.resolve()
    await finish.promise
    return id
  }
  await hooks.create()
  data.copy(png)
  children[0].send('2:1\n')
  const pending = clock.fire(180)
  await started.promise
  const file = calls.writes[0].file
  try {
    takeOtherLease(storage)
    clock.repeat(2000)
    assert.ok(children[0].killed)
    assert.equal(state.lastError, codes.INSTANCE_CONFLICT)
    assert.ok(fs.existsSync(file))
    children[0].send('3:1\n')
  } finally {
    finish.resolve()
    await pending
  }
  assert.equal(fs.existsSync(file), false)
  assert.equal(state.lastError, codes.INSTANCE_CONFLICT)
  assert.equal(calls.writes.length, 1)
  storage.delete('clipboardWatcher.lease.v2')
  await runPoll()
  await runPoll()
  assert.equal(children.length, 2)
  assert.equal(calls.writes.length, 1)
  assert.equal(state.runtimeStatus, 'running')
  ui.disableWatcher()
  assert.deepEqual(clock.delays(), [])
})

test('Windows cannot strand a lease or leave the preference enabled when terminating a child reports an error', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor()
  const { storage, ui, calls } = setup(t, {}, { platform: 'win32', spawn })
  await hooks.create()
  let ended = false
  children[0].stdin.end = () => { ended = true }
  children[0].kill = () => { throw Error('private-process-details') }
  ui.disableWatcher()
  assert.ok(ended)
  assert.equal(JSON.parse(storage.get('clipboardWatcher')).enabled, false)
  assert.ok(!storage.has('clipboardWatcher.lease.v2'))
  assert.deepEqual(clock.delays(), [])
  assert.ok(calls.warnings.every(w => !w.includes('private-process-details')))
})

test('Windows discards a stale file-list response and handles the next signal once', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor()
  const waiting = deferred()
  const { data, calls } = setup(t, { importMultipleFiles: true, folderIdFiles: 'main' }, {
    platform: 'win32', spawn,
    exec(cmd, args, opts, cb) { waiting.resolve(cb) },
  })
  await hooks.create()
  const proc = children[0]
  proc.send('2:2\n')
  const first = clock.fire(180)
  const reply = await waiting.promise
  data.copy(reference)
  proc.send('3:1\n')
  reply(null, path.join(root, 'logo.png'))
  await first
  assert.equal(calls.writes.length, 0)
  await clock.fire(180)
  assert.deepEqual(calls.writes.map(entry => entry.options.folders), [['main']])
  hooks.exit()
  assert.ok(proc.killed)
  assert.deepEqual(clock.delays(), [])
  assert.deepEqual(clock.intervals(), [])
})

test('Windows library switch and incompatible version stop the signal source before further writes', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor()
  const { data, calls, state, codes, ui } = setup(t, {}, { platform: 'win32', spawn })
  await hooks.create()
  data.version = '4.1.0'
  data.copy(png)
  children[0].send('2:1\n')
  await clock.fire(180)
  assert.equal(state.lastError, codes.LIBRARY_NEWER)
  assert.ok(children[0].killed)
  assert.deepEqual(clock.delays(), [])
  data.version = '4.0.0'
  ui.disableWatcher()
  await ui.enableWatcher()
  children[1].send('3:1\n')
  eagle.library.path = '/fixtures/B.library'
  await hooks.changed()
  children[1].send('4:1\n')
  assert.ok(children[1].killed)
  assert.equal(state.lastError, codes.LIBRARY_CHANGED)
  assert.equal(calls.writes.length, 0)
  assert.deepEqual(clock.delays(), [])
  assert.deepEqual(clock.intervals(), [])
})

test('macOS screenshot with the watcher off only updates the clipboard and is not replayed', async t => {
  const clock = fakeTimers(t)
  const { ui, data, state, calls, runPoll } = setup(t, { enabled: false, folderIdScreenshot: 'main' }, {
    exec(cmd, args, options, cb, input) {
      if (cmd === '/usr/bin/osascript') return cb(null, String(input.count))
      assert.equal(cmd, '/usr/sbin/screencapture')
      assert.deepEqual(args, ['-ic'])
      input.copy(png)
      cb(null)
    },
  })
  await hooks.create()
  assert.equal(await ui.triggerScreenshot(), true)
  assert.equal(data.buffer, png)
  assert.equal(state.lastScreenshotAt, 0)
  assert.equal(calls.reads + calls.writes.length, 0)
  assert.deepEqual(clock.delays(), [])
  await ui.enableWatcher()
  await runPoll()
  assert.equal(calls.writes.length, 0)
  data.copy(reference)
  await runPoll()
  assert.deepEqual(calls.writes.map(entry => entry.options.folders), [['main']])
})

test('macOS skips a stationary screenshot across a folder switch but accepts a fresh copy of the same pixels', async t => {
  const clock = fakeTimers(t)
  let countReads = 0
  const { ui, data, calls, runPoll, state } = setup(t, { folderId: 'shots' }, {
    exec(cmd, args, opts, cb, input) {
      if (cmd === '/usr/bin/osascript') {
        countReads++
        return cb(null, String(input.count))
      }
      assert.equal(cmd, '/usr/sbin/screencapture')
      input.copy(png)
      cb(null)
    },
  })
  await hooks.create()
  assert.ok(await ui.triggerScreenshot())
  assert.equal(countReads, 2)
  const checks = calls.checks
  for (let n = 0; n < 4; n++) await runPoll()
  assert.equal(calls.checks, checks)
  assert.deepEqual(calls.writes.map(w => w.options.folders), [['shots']])
  assert.equal(state.lastScreenshotAt, 0)
  await ui.selectFolder('clips')
  await runPoll()
  assert.equal(calls.writes.length, 1)
  // 两次轮询之间重复制同一张小图。中间即使出现文字，监听器也未必能看到。
  data.copy(png)
  await runPoll()
  assert.deepEqual(calls.writes.map(w => w.options.folders), [['shots'], ['clips']])
  assert.equal(state.lastImport.source, 'clipboard')
  assert.equal(state.observedChange, null)
  const after = countReads
  data.copy(png)
  await runPoll()
  assert.equal(calls.writes.length, 2)
  assert.equal(countReads, after)
  assert.deepEqual(clock.delays(), [1000])
})

test('macOS same-folder screenshots keep the normal small-image fast path', async t => {
  let countReads = 0
  const { ui, data, calls, runPoll } = setup(t, {}, {
    exec(cmd, args, opts, cb, input) {
      if (cmd === '/usr/bin/osascript') { countReads++; return cb(null, String(input.count)) }
      assert.equal(cmd, '/usr/sbin/screencapture')
      input.copy(png)
      cb(null)
    },
  })
  await hooks.create()
  assert.ok(await ui.triggerScreenshot())
  await runPoll()
  data.copy(png)
  await runPoll()
  assert.equal(calls.writes.length, 1)
  assert.equal(countReads, 2)
})

test('macOS skips further sequence reads when the selected destination already contains the button screenshot', async t => {
  let countReads = 0
  const { ui, data, calls, state, runPoll } = setup(t, { folderId: 'shots' }, {
    exec(cmd, args, opts, cb, input) {
      if (cmd === '/usr/bin/osascript') { countReads++; return cb(null, String(input.count)) }
      assert.equal(cmd, '/usr/sbin/screencapture')
      input.copy(png)
      cb(null)
    },
  })
  data.items.shots = [metadata(png)]
  await hooks.create()
  assert.ok(await ui.triggerScreenshot())
  assert.equal(state.observedChange, null)
  data.copy(png)
  await runPoll()
  assert.equal(countReads, 2)
  assert.equal(calls.writes.length, 0)
  assert.deepEqual(calls.indexed, ['shots'])
})

test('macOS cannot turn a cancelled follow-up selection or a failed sequence check into a clipboard import', async t => {
  let capture = 0
  let fail = false
  const { ui, data, calls, state, runPoll } = setup(t, { folderId: 'shots' }, {
    exec(cmd, args, opts, cb, input) {
      if (cmd === '/usr/bin/osascript') return fail ? cb(Error('unavailable')) : cb(null, String(input.count))
      assert.equal(cmd, '/usr/sbin/screencapture')
      if (++capture === 1) input.copy(png)
      cb(null)
    },
  })
  await hooks.create()
  assert.equal(await ui.triggerScreenshot(), true)
  assert.equal(await ui.triggerScreenshot(), false)
  await ui.selectFolder('main')
  assert.equal(calls.writes.length, 1)
  assert.equal(state.lastScreenshotAt, 0)
  fail = true
  await runPoll()
  assert.equal(state.lastError, 'POLL_FAILED')
  assert.equal(calls.writes.length, 1)
  fail = false
  await runPoll()
  assert.equal(calls.writes.length, 1)
  data.copy(png)
  await runPoll()
  assert.deepEqual(calls.writes.map(w => w.options.folders), [['shots'], ['main']])
})

for (const key of ['folderIdScreenshot', 'folderIdClipboard', 'folderIdFiles']) {
  test('a different ' + key + ' requires explicit confirmation before any automatic access', async t => {
    const clock = fakeTimers(t)
    const { ui, storage, data, calls, state, runPoll } = setup(t, { version: 2, [key]: 'shots' })
    const raw = storage.get('clipboardWatcher')
    data.copy(png)
    await hooks.create()
    await hooks.show()
    assert.equal(storage.get('clipboardWatcher'), raw)
    assert.equal(ui.updateRouteFolder, undefined)
    assert.equal(state.config.enabled, false)
    assert.equal(state.config.needsFolderConfirmation, true)
    assert.equal(state.config.resumeOnConfirm, true)
    assert.equal(state.config.legacyFolders[key], 'shots')
    assert.equal(state.config[key], undefined)
    assert.equal(await ui.enableWatcher(), false)
    assert.equal(await ui.triggerScreenshot(), false)
    assert.throws(() => ui.saveConfig({ needsFolderConfirmation: false }))
    assert.throws(() => ui.saveConfig({ enabled: true }))
    assert.throws(() => ui.saveConfig({ [key]: 'files' }))
    await ui.resetFolderIndex()
    await runPoll()
    assert.deepEqual(clock.delays(), [])
    assert.deepEqual(clock.intervals(), [])
    assert.equal(calls.checks + calls.reads + calls.indexed.length + calls.writes.length, 0)
    await ui.selectFolder('clips')
    await ui.saveConfig({ tags: 'chosen' })
    const pending = JSON.parse(storage.get('clipboardWatcher'))
    assert.equal(pending.needsFolderConfirmation, true)
    assert.equal(pending.enabled, false)
    assert.equal(pending.legacyFolders[key], 'shots')
    assert.equal(pending.legacyFolders.folderId, 'main')
    assert.equal(pending.version, 3)
    assert.equal(await ui.confirmFolder('main'), false)
    assert.equal(calls.checks + calls.reads + calls.indexed.length, 0)
    assert.equal(await ui.confirmFolder('clips'), true)
    assert.equal(await ui.confirmFolder('clips'), false)
    await runPoll()
    assert.equal(calls.writes.length, 0)
    assert.deepEqual(calls.indexed, ['clips'])
    data.copy(reference)
    await runPoll()
    assert.deepEqual(calls.writes.map(w => w.options.folders), [['clips']])
    const { normalizeConfig } = require('../js/lib/config')
    const confirmed = JSON.parse(storage.get('clipboardWatcher'))
    assert.equal(confirmed.needsFolderConfirmation, false)
    assert.equal(confirmed.legacyFolders[key], 'shots')
    assert.equal(confirmed.enabled, true)
    assert.deepEqual(normalizeConfig(confirmed), confirmed)
    assert.deepEqual(normalizeConfig(pending), pending)
  })
}

test('an upgrade with matching or empty targets keeps ordinary startup and statistics', async t => {
  const { ui, storage, state, calls } = setup(t, {
    folderIdClipboard: 'main', folderIdFiles: '', folderIdScreenshot: null,
  })
  storage.set('clipboardWatcher.stats', '{"lifetimeCount":76}')
  await hooks.create()
  assert.deepEqual(calls.indexed, ['main'])
  assert.equal(state.runtimeStatus, 'running')
  assert.equal(state.config.needsFolderConfirmation, false)
  assert.equal(ui.getSnapshot().lifetimeCount, 76)
  assert.equal(state.config.legacyFolders.folderIdClipboard, 'main')
  assert.equal(state.config.folderIdClipboard, undefined)
})

test('disabled upgrades stay off after confirmation, and a missing folder cannot be confirmed', async t => {
  const { ui, state, calls } = setup(t, { enabled: false, folderId: null, folderIdFiles: 'files' })
  await hooks.create()
  assert.equal(await ui.confirmFolder(null), false)
  await ui.selectFolder('missing')
  assert.equal(await ui.confirmFolder('missing'), false)
  await ui.selectFolder('main')
  assert.equal(await ui.confirmFolder('main'), true)
  assert.equal(state.config.needsFolderConfirmation, false)
  assert.equal(state.config.enabled, false)
  assert.equal(calls.checks + calls.reads + calls.indexed.length + calls.writes.length, 0)
  assert.ok(await ui.enableWatcher())
  assert.deepEqual(calls.indexed, ['main'])
})

test('storage failure and library changes cannot bypass pending migration', async t => {
  const { ui, state, storage, calls, runPoll } = setup(t, { folderIdFiles: 'files' })
  await hooks.create()
  const before = storage.get('clipboardWatcher')
  const write = localStorage.setItem
  localStorage.setItem = () => { throw Error('no space') }
  await assert.rejects(ui.confirmFolder('main'), /no space/)
  assert.equal(storage.get('clipboardWatcher'), before)
  assert.equal(state.config.enabled, false)
  assert.equal(state.config.needsFolderConfirmation, true)
  assert.equal(state.lastError, 'CONFIG_SAVE_FAILED')
  localStorage.setItem = write
  eagle.library.path = '/fixtures/B.library'
  assert.equal(await ui.confirmFolder('main'), false)
  await hooks.changed()
  await runPoll()
  assert.equal(state.config.needsFolderConfirmation, true)
  assert.equal(calls.reads + calls.checks + calls.indexed.length + calls.writes.length, 0)
})

test('Windows starts no helper on migration and checks only the confirmed folder on resume', async t => {
  const clock = fakeTimers(t)
  const { spawn, children } = windowsMonitor('3:1\n')
  const { ui, data, calls, state } = setup(t, { folderIdFiles: 'files' }, { platform: 'win32', spawn })
  await hooks.create()
  assert.equal(children.length, 0)
  assert.equal(await ui.enableWatcher(), false)
  assert.equal(children.length, 0)
  assert.deepEqual(clock.delays(), [])
  assert.ok(await ui.confirmFolder('main'))
  assert.equal(children.length, 1)
  assert.equal(state.config.needsFolderConfirmation, false)
  assert.deepEqual(calls.indexed, ['main'])
  data.copy(png)
  children[0].send('4:1\n')
  await clock.fire(180)
  assert.deepEqual(calls.writes.map(w => w.options.folders), [['main']])
  ui.disableWatcher()
  assert.ok(children[0].killed)
})

test('a failed system selection has an actionable message, leaves no trace of user paths and can retry', async t => {
  let denied = true
  const { ui, calls, state, runPoll } = setup(t, {}, {
    exec(cmd, args, opts, cb, input) {
      if (cmd === '/usr/bin/osascript') return cb(null, String(input.count))
      assert.equal(cmd, '/usr/sbin/screencapture')
      if (denied) return cb(Object.assign(Error('private/path/capture.png'), { code: 1 }))
      input.copy(png)
      cb(null)
    },
  })
  await hooks.create()
  assert.equal(await ui.triggerScreenshot(), false)
  await runPoll()
  assert.equal(calls.writes.length, 0)
  assert.equal(state.capturing, false)
  assert.equal(state.lastScreenshotAt, 0)
  assert.equal(state.lastError, 'SCREENSHOT_FAILED')
  assert.match(calls.warnings.join(' '), /screen capture failed/)
  assert.doesNotMatch(calls.warnings.join(' '), /private|capture.png|bundle.js/)
  const { messages } = require('../js/lib/i18n')
  assert.match(messages.zh.errors.SCREENSHOT_FAILED, /录屏/)
  assert.match(messages.en.errors.SCREENSHOT_FAILED, /Screen Recording/)
  denied = false
  assert.equal(await ui.triggerScreenshot(), true)
  assert.equal(state.lastError, null)
  assert.deepEqual(calls.writes.map(w => w.options.folders), [['main']])
  assert.equal(state.lastImport.source, 'screenshot')
})

for (const failedRead of [1, 2]) {
  test('a missing clipboard serial #' + failedRead + ' cannot turn a cancelled selection into an old image import', async t => {
    let read = 0
    let capture = false
    const { ui, state, data, calls, runPoll } = setup(t, {}, {
      exec(cmd, args, options, cb, input) {
        if (cmd === '/usr/bin/osascript') {
          if (capture && ++read === failedRead) return cb(Error('unavailable'))
          return cb(null, String(input.count))
        }
        assert.equal(cmd, '/usr/sbin/screencapture')
        cb(null)
      },
    })
    data.copy(png)
    await hooks.create()
    capture = true
    assert.equal(await ui.triggerScreenshot(), false)
    assert.equal(state.lastError, 'SCREENSHOT_UNVERIFIED')
    assert.equal(state.lastScreenshotAt, 0)
    assert.equal(state.capturing, false)
    await runPoll()
    assert.equal(calls.writes.length, 0)
    data.copy(reference)
    await runPoll()
    assert.equal(calls.writes.length, 1)
    assert.equal(state.lastImport.source, 'clipboard')
  })
}

test('the panel uses the Eagle interface language before the system fallback on creation and reopen', async t => {
  setup(t, { enabled: false })
  const { t: translate, detectLocale } = require('../js/lib/i18n')
  const old = Object.getOwnPropertyDescriptor(global, 'navigator')
  try {
    Object.defineProperty(global, 'navigator', { value: { language: 'zh-CN' }, configurable: true })
    eagle.app.locale = 'en'
    await hooks.create()
    assert.equal(translate('fields.settings'), 'Settings')
    eagle.app.locale = 'zh_CN'
    Object.defineProperty(global, 'navigator', { value: { language: 'en-US' }, configurable: true })
    await hooks.show()
    assert.equal(translate('fields.settings'), '设置')
    delete eagle.app.locale
    assert.equal(detectLocale(), 'en')
    Object.defineProperty(eagle.app, 'locale', { get() { throw new Error('unavailable') } })
    assert.equal(detectLocale(), 'en')
  } finally {
    if (old) Object.defineProperty(global, 'navigator', old)
    else delete global.navigator
  }
})
