/*
 * lib/files.js — 同步目录只查文件状态，按需读取用户复制文件和同大小候选的文件头。
 */
const fs = require('fs')
const platform = require('./platform')
const path = require('path')
const { ERROR_CODES } = require('./constants')
const { hashFromPrefix, problem } = require('./utils')

async function readFileHash(file) {
  if (!file || !path.isAbsolute(file)) throw problem(ERROR_CODES.FILE_UNAVAILABLE)
  const stat = await fs.promises.lstat(file)
  if (!stat.isFile() || stat.size <= 0 || stat.blocks === 0) throw problem(ERROR_CODES.FILE_UNAVAILABLE)
  const { checkFile } = platform()
  if (checkFile) await checkFile(file)

  const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const current = await handle.stat()
    if (current.ino !== stat.ino || current.size !== stat.size || current.mtimeMs !== stat.mtimeMs) {
      throw problem(ERROR_CODES.FILE_UNAVAILABLE)
    }
    const head = Buffer.alloc(Math.min(24, stat.size))
    const { bytesRead } = await handle.read(head, 0, head.length, 0)
    const after = await handle.stat()
    if (bytesRead !== head.length || after.size !== current.size || after.mtimeMs !== current.mtimeMs) {
      throw problem(ERROR_CODES.FILE_UNAVAILABLE)
    }
    return { hash: hashFromPrefix(stat.size, head), size: stat.size }
  } finally {
    await handle.close()
  }
}

module.exports = { readFileHash }
