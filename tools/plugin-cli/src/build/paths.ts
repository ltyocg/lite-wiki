import { createPluginResourcePath, type PluginManifest } from '@lite-wiki/core'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'

export type BuildPluginDefinition = PluginManifest & {
  contentModulesEntry?: string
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

export function createPluginWorkerEntries(
  plugins: readonly Pick<BuildPluginDefinition, 'contentModulesEntry'>[],
  root: string
): { absolutePath: string; name: string }[] {
  const toEntry = (absolutePath: string) => ({
    absolutePath,
    name: normalizePath(path.relative(root, absolutePath)).replace(/\.[^.]+$/, '')
  })
  return plugins.flatMap(({ contentModulesEntry }) => (contentModulesEntry ? [toEntry(contentModulesEntry)] : []))
}

export function toSourcePath(relativePath: string): string {
  return `${sourcePrefix}${normalizePath(relativePath).replace(/\.(?:tsx?|jsx?)$/, '.js')}`
}

export function createPluginSourcePathMapper(
  pluginDefinitions: readonly Pick<BuildPluginDefinition, 'id' | 'sourceDirectory'>[],
  options?: {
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

  const systemMappings = (options?.systemMappings ?? [])
    .map((candidate) => ({
      outputDirectory: normalizePath(candidate.outputDirectory).replace(/\/+$/, ''),
      sourceDirectory: normalizePath(candidate.sourceDirectory).replace(/\/+$/, '')
    }))
    .toSorted((left, right) => right.sourceDirectory.length - left.sourceDirectory.length)

  return (relativePath) => {
    const normalizedPath = normalizePath(relativePath)
    const mapping = mappings.find(
      ({ sourceDirectory }) => normalizedPath === sourceDirectory || normalizedPath.startsWith(`${sourceDirectory}/`)
    )
    const systemMapping = systemMappings.find(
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
    if (!mapping) throw new Error(`Unmapped source path: ${relativePath}`)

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

export function resolveRelativeModuleFilePath(basePath: string): string | null {
  const candidates = [
    basePath,
    `${basePath}.js`,
    `${basePath}.jsx`,
    `${basePath}.mjs`,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.json`,
    `${basePath}.css`,
    `${basePath}.txt`,
    path.join(basePath, 'index.js'),
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.tsx')
  ]
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null
}
