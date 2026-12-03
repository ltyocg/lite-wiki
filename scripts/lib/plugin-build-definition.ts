import { assertPluginHtmlDefinition, type PluginHtmlDefinition } from '@lite-wiki/core'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { getThirdPartyDependencies } from '../../packages/plugin-cli/src/build/dependencies.ts'
import { importPluginHostModule } from '../../packages/plugin-cli/src/build/hooks.ts'
import { type BuildPluginDefinition, normalizePath } from '../../packages/plugin-cli/src/build/paths.ts'
import { loadPluginPackageSync } from '../../packages/plugin-cli/src/plugin-package.ts'
import type { ApplicationPluginReference } from './first-party-plugin-catalog.ts'

export function resolveBuildPluginDefinitions(
  pluginReferences: readonly ApplicationPluginReference[],
  root: string
): readonly BuildPluginDefinition[] {
  const ids = new Set<string>()
  return pluginReferences.map((reference) => {
    const sourceFile = fileURLToPath(reference.sourceUrl)
    const pkg = loadPluginPackageSync(path.dirname(path.dirname(sourceFile)), root)
    if (ids.has(pkg.manifest.id)) throw new Error('Duplicate Plugin ID: ' + pkg.manifest.id)
    ids.add(pkg.manifest.id)
    return {
      ...pkg.manifest,
      dependencies: getThirdPartyDependencies(pkg.packageJson.dependencies, pkg.directory),
      sourceDirectory: getPluginSourceDirectory(reference.sourceUrl, root),
      ...(pkg.contentModulesEntry ? { contentModulesEntry: pkg.contentModulesEntry } : {}),
      packageDirectory: pkg.directory,
      browserEntries: pkg.browserEntries,
      ...(pkg.buildEntry ? { buildEntry: pkg.buildEntry } : {}),
      ...(pkg.htmlEntry ? { htmlEntry: pkg.htmlEntry } : {})
    }
  })
}

export function getPluginSourceDirectory(sourceUrl: string, root: string): string {
  const file = fileURLToPath(sourceUrl)
  if (!/^index\.tsx?$/.test(path.basename(file)))
    throw new Error('插件源码入口必须命名为 index.ts 或 index.tsx：' + file)
  const directory = normalizePath(path.relative(root, path.dirname(file)))
  if (!/^plugins\/[^/]+\/src$/.test(directory)) throw new Error('插件源码必须位于 plugins/<plugin>/src：' + file)
  return directory
}

export function getPluginDirectoryName(sourceUrl: string): string {
  return path.basename(path.dirname(path.dirname(fileURLToPath(sourceUrl))))
}

export async function loadBuildHtmlDefinitions(
  references: readonly ApplicationPluginReference[]
): Promise<readonly PluginHtmlDefinition[]> {
  const definitions: PluginHtmlDefinition[] = []
  for (const reference of references) {
    if (!reference.package.htmlEntry) continue
    const url = pathToFileURL(reference.package.htmlEntry)
    url.searchParams.set('html', String(Date.now()))
    const module = await importPluginHostModule(url)
    const definition = { id: reference.definition.id, html: module.default as PluginHtmlDefinition['html'] }
    assertPluginHtmlDefinition(definition)
    definitions.push(definition)
  }
  return definitions
}
