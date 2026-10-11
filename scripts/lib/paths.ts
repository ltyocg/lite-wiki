import path from 'node:path'

const dependencyPrefix = 'lw://vendor/'
const runtimePrefix = 'lw://system/runtime/'
const sourcePrefix = 'lw://system/'
const shadowCorePrefix = 'lw://system/shadow/core/'
const bootPrefix = 'lw://system/boot/'

export function normalizePath(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

export function toSourcePath(relativePath: string): string {
  return `${sourcePrefix}${normalizePath(relativePath).replace(/\.tsx?$/, '.js')}`
}

export function toShadowCorePath(relativePath: string): string {
  const normalizedPath = normalizePath(relativePath).replace(/\.tsx?$/, '.js')
  return `${shadowCorePrefix}${normalizedPath}`
}

export function toBootPath(relativePath: string): string {
  const normalizedPath = normalizePath(relativePath).replace(/\.tsx?$/, '.js')
  const bootRelativePath = normalizedPath === 'boot.js' || normalizedPath === 'index.js' ? 'index.js' : normalizedPath
  return `${bootPrefix}${bootRelativePath}`
}

export function toDependencyPath(relativePath: string): string {
  return `${dependencyPrefix}${normalizePath(relativePath).replace(/\.tsx?$/, '.js')}`
}

export function toRuntimePath(relativePath: string): string {
  return `${runtimePrefix}${normalizePath(relativePath).replace(/\.tsx?$/, '.js')}`
}
