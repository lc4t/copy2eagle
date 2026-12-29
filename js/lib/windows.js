/*
 * Windows：监听期间只读系统变更序号及格式标志。后台任务不接触图片、文本和路径。
 * 管道关闭即退出。启动失败、输出无效或失去心跳时由 poll.js 退回普通轮询。
 */
const path = require('path')
const os = require('os')
const diagnostics = require('./windows-diagnostics')
const { spawn } = require('child_process')
const { MULTI_FILE_MAX, SHELL_TIMEOUT_MS, ERROR_CODES } = require('./constants')

const fileFormats = ['CF_HDROP', 'FileDrop']
const additionalFileFormats = ['Shell IDList Array', 'FileNameW', 'FileName']
const preferImage = true
const hints = {
  zh: {
    multi: '在资源管理器里选中本机图片，按 Ctrl+C。每次最多检查 50 个文件。',
    interval: '监听助手不可用时，按这个间隔检查剪贴板。',
    capture: '请先开启自动保存，再用 Win+Shift+S 框选。截图会按复制的图片保存。',
  },
  en: {
    multi: 'Select local images in File Explorer and press Ctrl+C. Up to 50 files are checked per copy.',
    interval: 'If the helper stops, the clipboard is checked at this interval.',
    capture: 'Turn on auto-save, then press Win+Shift+S. Screenshots are saved as copied images.',
  },
}


// 长监听和按需文件列表都使用系统程序，不搜索工作目录或 PATH。
function powerShellPath() {
  const root = process.env.SystemRoot || 'C:\\Windows'
  if (!/^[A-Za-z]:[\\/]/.test(root)) throw Error('Invalid Windows system root')
  return path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

// 只使用系统 Windows PowerShell 和 .NET。C# 循环避免每次观察都启动进程或编译脚本。
// Windows 剪贴板序号可能回绕，只比较是否不同。复制时连续更新的格式由调用方合并。
const WATCH = String.raw`$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public static class ClipboardChanges {
  [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
  static volatile bool closed;
  public static void Watch() {
    var reader = new Thread(() => {
      try { Console.OpenStandardInput().ReadByte(); }
      finally { closed = true; }
    });
    reader.IsBackground = true;
    reader.Start();
    var time = Stopwatch.StartNew();
    long heartbeat = 0;
    uint previous = 0;
    while (!closed) {
      uint number = GetClipboardSequenceNumber();
      if (number == 0) return;
      if (previous != number || time.ElapsedMilliseconds >= heartbeat) {
        int flags = 0;
        if (IsClipboardFormatAvailable(2) || IsClipboardFormatAvailable(8) || IsClipboardFormatAvailable(17)) flags |= 1;
        if (IsClipboardFormatAvailable(15)) flags |= 2;
        if (IsClipboardFormatAvailable(13)) flags |= 4;
        if (number == GetClipboardSequenceNumber()) {
          Console.WriteLine("{0}:{1}", number, flags);
          Console.Out.Flush();
          previous = number;
          heartbeat = time.ElapsedMilliseconds + 4000;
        }
      }
      Thread.Sleep(60);
    }
  }
}
'@
[ClipboardChanges]::Watch()`

function startWindowsMonitor(wake) {
  if (os.platform() !== 'win32') return null
  let child
  let timer
  let stopped = false
  let pending = ''
  let sample = null
  let resolve
  const ready = new Promise(done => { resolve = done })

  function stop(failed = false) {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    sample = null
    resolve()
    if (child && child.exitCode === null && !child.killed) {
      // 先关闭控制管道。即使子进程已退出或系统拒绝终止，也要完成停用和释放租约。
      try { child.stdin?.end() } catch {
        try { child.stdin?.destroy() } catch {}
      }
      try { child.kill() } catch {
        eagle.log.warn('[clipboard-watcher] Windows monitor termination failed after closing stdin')
      }
    }
    diagnostics.trace?.('monitor-stop', { failed })
    if (failed) {
      eagle.log.warn('[clipboard-watcher] Windows clipboard monitor unavailable, using polling')
      wake()
    }
  }

  function arm(ms) {
    clearTimeout(timer)
    timer = setTimeout(() => stop(true), ms)
  }

  function receive(chunk) {
    if (stopped) return
    pending += chunk.toString('ascii')
    const lines = pending.split('\n')
    pending = lines.pop()
    if (pending.length > 16) return stop(true)
    for (const line of lines) {
      const match = /^([1-9]\d{0,9}):([0-7])\r?$/.exec(line)
      if (!match || Number(match[1]) > 0xffffffff) return stop(true)
      arm(12000)
      const seq = Number(match[1])
      const flags = Number(match[2])
      if (seq === sample?.seq) continue
      const first = !sample
      sample = { seq, image: !!(flags & 1), files: !!(flags & 2), text: !!(flags & 4) }
      diagnostics.trace?.(first ? 'monitor-ready' : 'change', { image: sample.image, files: sample.files })
      if (first) resolve()
      else wake()
    }
  }

  try {
    child = spawn(powerShellPath(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WATCH], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    })
    const failed = () => stop(true)
    child.on('error', failed)
    child.once('exit', failed)
    child.stdin.on('error', failed)
    child.stdout.on('error', failed)
    child.stdout.on('data', receive)
    arm(3500)
  } catch {
    stop(true)
  }
  return { ready, get sample() { return sample }, stop: () => stop() }
}

// Windows 的 fs、PowerShell 和宿主异常可能在消息及栈帧里嵌入私人路径。
// 保留可定位的 bundle 行列号和错误代码。其他平台沿用原来的错误详情。
function errorDetail(err) {
  const code = err?.watcherCode || err?.code
  const frames = String(err?.stack || '').match(/bundle\.js:\d+:\d+/g) || []
  return [/^[A-Z][A-Z0-9_]{1,40}$/.test(code) ? code : 'ERROR', ...frames.slice(0, 6)].join(' ')
}

function parsePathList(stdout) {
  if (typeof stdout !== 'string') return []
  return stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MULTI_FILE_MAX)
}

function readFileBatch(runFile) {
  return new Promise((resolve, reject) => {
    const script =
      "$ErrorActionPreference='Stop';" +
      // Windows PowerShell 5.1 默认按控制台代码页输出，Node 的 UTF-8 解码会损坏中文路径。
      ' [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);' +
      " Get-Clipboard -Format FileDropList |" +
      ' ForEach-Object { $_.FullName }'
    runFile(
      powerShellPath(),
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: SHELL_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' },
      (err, stdout) => {
        if (err) {
          // 子进程错误可能包含命令和文件路径，不能传递给通用日志。
          reject(new Error('Cannot read clipboard file list'))
          return
        }
        resolve({ paths: parsePathList(stdout) })
      }
    )
  })
}

// 只在本机监听期间持有句柄。合并一次复制产生的多次格式变化，
// 正在等 Eagle 回执时只记下唤醒请求，不增加第二条轮询链。
function createMonitor({ wake, lost, read, idle, resetIdle }) {
  const { state } = require('./state')
  const { acquireLease } = require('./instance')
  const { assertCurrentLibrary, problem } = require('./library')
  const delay = 180
  let child = null
  let seen = null
  let pending = false
  let retries = 0

  function stop() {
    child?.stop()
    child = null
    pending = false
    retries = 0
  }

  function requireLease() {
    assertCurrentLibrary()
    const lease = acquireLease()
    if (lease.owned) return
    state.instanceConflict = lease.conflict
    throw problem(lease.conflict ? ERROR_CODES.INSTANCE_CONFLICT : ERROR_CODES.INSTANCE_UNAVAILABLE)
  }

  async function poll(epoch, current) {
    if (!child) {
      // 回填和子进程启动都可能耗时，两次异步等待后均重新核实归属。
      requireLease()
      child = startWindowsMonitor(() => {
        if (!wake(epoch, delay)) return
        pending = true
        retries = 0
      })
      await child.ready
      if (!current()) return
      requireLease()
    }
    const sample = child.sample
    if (!sample) {
      if (seen !== null) state.needsBaseline = true
      seen = null
      return read(current, state.needsBaseline)
    }
    if (state.needsBaseline) {
      seen = sample.seq
      state.observedHash = state.observedChange = state.lastFileBatchKey = null
      state.largeClipboard = false
      state.lastScreenshotAt = 0
      return
    }
    if (seen === sample.seq) {
      idle()
      return
    }
    const result = await read(current, false, sample)
    if (!current() || sample !== child?.sample) return
    if (result === false) {
      // 剪贴板格式可能早于实际内容到达。只重试读取，不重放已提交的导入。
      resetIdle()
      if (++retries > 2) throw new Error('Windows clipboard is not ready')
      pending = true
      return
    }
    retries = 0
    seen = sample.seq
  }

  return {
    poll, stop,
    begin() { pending = false },
    get active() { return !!child },
    get sample() { return child?.sample },
    get nextDelay() { return pending ? delay : null },
    onLeaseLoss(lease) {
      if (!child) return
      stop()
      lost(lease)
    },
  }
}

module.exports = {
  host: 'win32', fileFormats, additionalFileFormats, preferImage, hints,
  ...diagnostics, errorDetail,
  createMonitor, startWindowsMonitor, powerShellPath, readFileBatch,
}
