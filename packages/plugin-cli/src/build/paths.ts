import { createPluginResourcePath } from '@lite-wiki/core'
import path from 'node:path'

type BuildPluginDefinition = {
  id: string
  sourceDirectory: string
}

const dependencyPrefix = '$:/dependencies/'
const runtimePrefix = '$:/runtime/'
const sourcePrefix = '$:/core/'
const bootPrefix = '$:/boot/'

export function normalizePath(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

export function toSourcePath(relativePath: string): string {
  return `${sourcePrefix}${normalizePath(relativePath).replace(/\.tsx?$/, '.js')}`
}

export function createPluginSourcePathMapper(
  pluginDefinitions: readonly BuildPluginDefinition[],
  options?: {
    entryMappings?: readonly {
      sourcePath: string
      targetPath: string
    }[]
    systemMappings?: readonly {
      outputDirectory: string
      sourceDirectory: string
    }[]
  },
): (relativePath: string) => string {
  const mappings = pluginDefinitions
    .map((plugin) => ({
      pluginId: plugin.id,
      sourceDirectory: normalizePath(plugin.sourceDirectory).replace(/\/+$/, ''),
    }))
    .toSorted((left, right) => right.sourceDirectory.length - left.sourceDirectory.length)
  const entryMappings = (options?.entryMappings ?? []).map((mapping) => ({
    sourcePath: normalizePath(mapping.sourcePath).replace(/\.tsx?$/, '.js'),
    targetPath: mapping.targetPath,
  }))

  return (relativePath) => {
    const normalizedPath = normalizePath(relativePath)
    const normalizedOutputPath = normalizedPath.replace(/\.tsx?$/, '.js')
    const entryMapping = entryMappings.find(
      ({ sourcePath }) => sourcePath === normalizedPath || sourcePath === normalizedOutputPath,
    )
    if (entryMapping) return entryMapping.targetPath
    const mapping = mappings.find(
      ({ sourceDirectory }) => normalizedPath === sourceDirectory || normalizedPath.startsWith(`${sourceDirectory}/`),
    )
    const systemMapping = options?.systemMappings
      ?.map((candidate) => ({
        ...candidate,
        sourceDirectory: normalizePath(candidate.sourceDirectory).replace(/\/+$/, ''),
        outputDirectory: normalizePath(candidate.outputDirectory).replace(/\/+$/, ''),
      }))
      .toSorted((left, right) => right.sourceDirectory.length - left.sourceDirectory.length)
      .find(
        ({ sourceDirectory }) => normalizedPath === sourceDirectory || normalizedPath.startsWith(`${sourceDirectory}/`),
      )
    if (systemMapping) {
      const systemRelativePath = normalizedPath.slice(systemMapping.sourceDirectory.length).replace(/^\/+/, '')
      if (!systemRelativePath) throw new Error(`系统资源路径不能为空：${relativePath}`)
      const systemOutputPath = systemMapping.outputDirectory
        ? `${systemMapping.outputDirectory}/${systemRelativePath}`
        : systemRelativePath
      return toSourcePath(systemOutputPath)
    }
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

export function toCssModuleRuntimePath(resourcePath: string): string {
  if (!resourcePath.endsWith('.module.css')) throw new Error(`不是 CSS Module 资源路径：${resourcePath}`)
  return `${resourcePath}.js`
}
