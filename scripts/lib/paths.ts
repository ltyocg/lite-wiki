import path from 'node:path'

export function normalizePath(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

export function toVirtualPath(relativePath: string): string {
  return `$:/${normalizePath(relativePath).replace(/\.tsx?$/, '.js')}`
}

export function sourceUrlForChunk(fileName: string): string {
  if (fileName === 'boot/boot.js') {
    return 'boot/boot.js'
  }

  return toVirtualPath(fileName)
}
