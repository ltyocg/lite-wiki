import type { ApplicationPluginDefinition } from '@lite-wiki/core/build'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getThirdPartyDependencies } from './dependencies.ts'
import type { ApplicationPluginReference } from './first-party-plugin-catalog.ts'
import { normalizePath } from './paths.ts'

export type BuildPluginDefinition = ApplicationPluginDefinition & {
  dependencies: Readonly<Record<string, string>>
  sourceDirectory: string
}

export function resolveBuildPluginDefinitions(
  pluginReferences: readonly ApplicationPluginReference[],
  repositoryRoot: string,
): readonly BuildPluginDefinition[] {
  return pluginReferences.map(({ definition, sourceUrl }) => {
    const sourceFile = fileURLToPath(sourceUrl)
    return {
      ...definition,
      dependencies: readThirdPartyDependencies(sourceFile, repositoryRoot),
      sourceDirectory: getPluginSourceDirectory(sourceUrl, repositoryRoot),
    }
  })
}

export function getPluginSourceDirectory(sourceUrl: string, repositoryRoot: string): string {
  const sourceFile = fileURLToPath(sourceUrl)
  if (path.basename(sourceFile) !== 'index.ts') {
    throw new Error(`插件源码入口必须命名为 index.ts：${sourceFile}`)
  }
  const sourceDirectory = normalizePath(path.relative(repositoryRoot, path.dirname(sourceFile)))
  if (!/^plugins\/[^/]+\/src$/.test(sourceDirectory)) {
    throw new Error(`插件源码入口必须位于 plugins/<plugin>/src：${sourceFile}`)
  }
  return sourceDirectory
}

export function getPluginDirectoryName(sourceUrl: string): string {
  const sourceFile = fileURLToPath(sourceUrl)
  const directoryName = path.basename(path.dirname(path.dirname(sourceFile)))
  if (!directoryName) throw new Error(`插件源码入口目录不能为空：${sourceFile}`)
  return directoryName
}

function readThirdPartyDependencies(sourceFile: string, repositoryRoot: string): Readonly<Record<string, string>> {
  const packageJsonPath = path.join(path.dirname(path.dirname(sourceFile)), 'package.json')
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as {
    dependencies?: Record<string, string>
  }
  return getThirdPartyDependencies(packageJson.dependencies, repositoryRoot)
}
