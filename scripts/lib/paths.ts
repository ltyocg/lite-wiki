import path from 'node:path'
import { createPluginResourcePath } from '../../src/kernel/index.ts'
import type { BuildPluginDefinition } from './plugin-build-definition.ts'

const dependencyPrefix = 'lw://vendor/'
const runtimePrefix = 'lw://system/runtime/'
const sourcePrefix = 'lw://system/'
const bootPrefix = 'lw://system/boot/'

export function normalizePath(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

export function toSourcePath(relativePath: string): string {
  return `${sourcePrefix}${normalizePath(relativePath).replace(/\.tsx?$/, '.js')}`
}

export function createPluginSourcePathMapper(
  pluginDefinitions: readonly BuildPluginDefinition[],
): (relativePath: string) => string {
  const mappings = pluginDefinitions
    .map((plugin) => ({
      pluginId: plugin.id,
      sourceDirectory: normalizePath(plugin.sourceDirectory).replace(/\/+$/, ''),
    }))
    .toSorted((left, right) => right.sourceDirectory.length - left.sourceDirectory.length)

  return (relativePath) => {
    const normalizedPath = normalizePath(relativePath)
    const mapping = mappings.find(
      ({ sourceDirectory }) => normalizedPath === sourceDirectory || normalizedPath.startsWith(`${sourceDirectory}/`),
    )
    if (!mapping) return toSourcePath(normalizedPath)

    const pluginRelativePath = normalizedPath.slice(mapping.sourceDirectory.length).replace(/^\/+/, '')
    if (!pluginRelativePath) throw new Error(`插件资源路径不能为空：${relativePath}`)
    return createPluginResourcePath(mapping.pluginId, pluginRelativePath.replace(/\.tsx?$/, '.js'))
  }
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
