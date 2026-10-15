import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ApplicationPluginDefinition } from '../../src/kernel/index.ts'
import type { ApplicationPluginReference } from '../../src/plugins/application-manifests.ts'
import { normalizePath } from './paths.ts'

export type BuildPluginDefinition = ApplicationPluginDefinition & {
  sourceDirectory: string
}

export function resolveBuildPluginDefinitions(
  pluginReferences: readonly ApplicationPluginReference[],
  srcDir: string,
): readonly BuildPluginDefinition[] {
  return pluginReferences.map(({ definition, sourceUrl }) => ({
    ...definition,
    sourceDirectory: getPluginSourceDirectory(sourceUrl, srcDir),
  }))
}

export function getPluginSourceDirectory(sourceUrl: string, srcDir: string): string {
  const sourceFile = fileURLToPath(sourceUrl)
  if (path.basename(sourceFile) !== 'index.ts') {
    throw new Error(`插件源码入口必须命名为 index.ts：${sourceFile}`)
  }
  const sourceDirectory = normalizePath(path.relative(srcDir, path.dirname(sourceFile)))
  if (!sourceDirectory.startsWith('plugins/') || sourceDirectory === 'plugins') {
    throw new Error(`插件源码入口必须位于 src/plugins 的直接或嵌套子目录：${sourceFile}`)
  }
  return sourceDirectory
}

export function getPluginDirectoryName(sourceUrl: string): string {
  const sourceFile = fileURLToPath(sourceUrl)
  const directoryName = path.basename(path.dirname(sourceFile))
  if (!directoryName) throw new Error(`插件源码入口目录不能为空：${sourceFile}`)
  return directoryName
}
