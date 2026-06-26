import path from 'node:path'

const dependencyPrefix = '@vendor/'
const runtimePrefix = '@runtime/'

export function normalizePath(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

export function toVirtualPath(relativePath: string): string {
  return `$:/${normalizePath(relativePath).replace(/\.tsx?$/, '.js')}`
}

export function toDependencyPath(relativePath: string): string {
  return `${dependencyPrefix}${normalizePath(relativePath).replace(/\.tsx?$/, '.js')}`
}

export function toRuntimePath(relativePath: string): string {
  return `${runtimePrefix}${normalizePath(relativePath).replace(/\.tsx?$/, '.js')}`
}
