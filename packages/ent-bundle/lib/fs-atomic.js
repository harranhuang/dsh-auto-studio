/**
 * 原子写文件：先写同目录临时文件再改名，进程中途退出也不会留下写了一半的目标文件。
 * content 可以是文本（按 UTF-8 写入）或 Buffer（图片等二进制）。
 */
import { randomBytes } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

export async function atomicWrite(file, content) {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, content, typeof content === 'string' ? 'utf8' : undefined)
  await rename(tmp, file)
}
