import { createPluginResourcePath, type PluginManifest, type PluginWorker } from '@lite-wiki/core'
import path from 'node:path'

export type BuildPluginDefinition = PluginManifest & {
  workerSources: readonly PluginWorker[]
  contentTypeSources: readonly {
    contentType: string
    file: string
  }[]
  packageDirectory: string
  buildEntry?: string
  htmlEntry?: string
  browserEntries: readonly string[]
  dependencies: Readonly<Record<string, string>>
  sourceDirectory: string
}

const dependencyPrefix = '$:/dependencies/'
const sourcePrefix = '$:/core/'
const bootPrefix = '$:/boot/'

export function normalizePath(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

export function toSourcePath(relativePath: string): string {
  return `${sourcePrefix}${normalizePath(relativePath).replace(/\.(?:tsx?|jsx?)$/, '.js')}`
}

export function createPluginSourcePathMapper(
  pluginDefinitions: readonly Pick<BuildPluginDefinition, 'id' | 'sourceDirectory'>[],
  options?: {
    entryMappings?: readonly {
      sourcePath: string
      targetPath: string
    }[]
    preserveExtensionsForPluginIds?: ReadonlySet<string>
    systemMappings?: readonly {
      outputDirectory: string
      sourceDirectory: string
    }[]
  }
): (relativePath: string) => string {
  // 嵌套的源码目录按最长前缀优先匹配，否则外层目录会吞掉内层插件的文件。
  const mappings = pluginDefinitions
    .map((plugin) => ({
      pluginId: plugin.id,
      sourceDirectory: normalizePath(plugin.sourceDirectory).replace(/\/+$/, '')
    }))
    .toSorted((left, right) => right.sourceDirectory.length - left.sourceDirectory.length)
  const entryMappings = (options?.entryMappings ?? []).map((mapping) => ({
    sourcePath: normalizePath(mapping.sourcePath).replace(/\.(?:tsx?|jsx?)$/, '.js'),
    targetPath: mapping.targetPath
  }))

  return (relativePath) => {
    const normalizedPath = normalizePath(relativePath)
    const normalizedOutputPath = normalizedPath.replace(/\.(?:tsx?|jsx?)$/, '.js')
    const entryMapping = entryMappings.find(
      ({ sourcePath }) => sourcePath === normalizedPath || sourcePath === normalizedOutputPath
    )
    if (entryMapping) return entryMapping.targetPath
    const mapping = mappings.find(
      ({ sourceDirectory }) => normalizedPath === sourceDirectory || normalizedPath.startsWith(`${sourceDirectory}/`)
    )
    const systemMapping = options?.systemMappings
      ?.map((candidate) => ({
        ...candidate,
        sourceDirectory: normalizePath(candidate.sourceDirectory).replace(/\/+$/, ''),
        outputDirectory: normalizePath(candidate.outputDirectory).replace(/\/+$/, '')
      }))
      .toSorted((left, right) => right.sourceDirectory.length - left.sourceDirectory.length)
      .find(
        ({ sourceDirectory }) => normalizedPath === sourceDirectory || normalizedPath.startsWith(`${sourceDirectory}/`)
      )
    if (systemMapping) {
      const systemRelativePath = normalizedPath.slice(systemMapping.sourceDirectory.length).replace(/^\/+/, '')
      if (!systemRelativePath) throw new Error(`System resource path cannot be empty: ${relativePath}`)
      const systemOutputPath = systemMapping.outputDirectory
        ? `${systemMapping.outputDirectory}/${systemRelativePath}`
        : systemRelativePath
      return toSourcePath(systemOutputPath)
    }
    if (!mapping) return toSourcePath(normalizedPath)

    const pluginRelativePath = normalizedPath.slice(mapping.sourceDirectory.length).replace(/^\/+/, '')
    if (!pluginRelativePath) throw new Error(`Plugin resource path cannot be empty: ${relativePath}`)
    const preserveExtension = options?.preserveExtensionsForPluginIds?.has(mapping.pluginId) ?? false
    return createPluginResourcePath(
      mapping.pluginId,
      preserveExtension ? pluginRelativePath : pluginRelativePath.replace(/\.(?:tsx?|jsx?)$/, '.js')
    )
  }
}

export function toBootPath(relativePath: string): string {
  const normalizedPath = normalizePath(relativePath).replace(/\.(?:tsx?|jsx?)$/, '.js')
  const bootRelativePath = normalizedPath === 'boot.js' || normalizedPath === 'index.js' ? 'index.js' : normalizedPath
  return `${bootPrefix}${bootRelativePath}`
}

export function toDependencyPath(relativePath: string): string {
  return `${dependencyPrefix}${normalizePath(relativePath).replace(/\.(?:tsx?|jsx?)$/, '.js')}`
}

export function toCssModuleRuntimePath(resourcePath: string): string {
  if (!resourcePath.endsWith('.module.css')) throw new Error(`Not a CSS Module resource path: ${resourcePath}`)
  return `${resourcePath}.js`
}
