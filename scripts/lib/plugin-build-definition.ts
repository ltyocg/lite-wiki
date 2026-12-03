import { assertPluginHtmlDefinition, type PluginHtmlDefinition } from '@lite-wiki/core'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { getThirdPartyDependencies } from '../../packages/plugin-cli/src/build/dependencies.ts'
import { importPluginHostModule } from '../../packages/plugin-cli/src/build/hooks.ts'
import { type BuildPluginDefinition, normalizePath } from '../../packages/plugin-cli/src/build/paths.ts'
import type { LoadedPluginPackage } from '../../packages/plugin-cli/src/plugin-package.ts'

export function resolveBuildPluginDefinitions(
  packages: readonly LoadedPluginPackage[],
  root: string
): readonly BuildPluginDefinition[] {
  const ids = new Set<string>()
  return packages.map((pkg) => {
    if (ids.has(pkg.manifest.id)) throw new Error('Duplicate Plugin ID: ' + pkg.manifest.id)
    ids.add(pkg.manifest.id)
    const sourceDirectory = normalizePath(path.relative(root, pkg.sourceRoot))
    if (!/^plugins\/[^/]+\/src$/.test(sourceDirectory)) {
      throw new Error('插件源码必须位于 plugins/<plugin>/src：' + pkg.sourceRoot)
    }
    return {
      ...pkg.manifest,
      dependencies: getThirdPartyDependencies(pkg.packageJson.dependencies, pkg.directory),
      sourceDirectory,
      ...(pkg.contentModulesEntry ? { contentModulesEntry: pkg.contentModulesEntry } : {}),
      packageDirectory: pkg.directory,
      browserEntries: pkg.browserEntries,
      ...(pkg.buildEntry ? { buildEntry: pkg.buildEntry } : {}),
      ...(pkg.htmlEntry ? { htmlEntry: pkg.htmlEntry } : {})
    }
  })
}

export async function loadBuildHtmlDefinitions(
  packages: readonly LoadedPluginPackage[]
): Promise<readonly PluginHtmlDefinition[]> {
  const definitions: PluginHtmlDefinition[] = []
  for (const { htmlEntry, manifest } of packages) {
    if (!htmlEntry) continue
    const url = pathToFileURL(htmlEntry)
    url.searchParams.set('html', String(Date.now()))
    const module = await importPluginHostModule(url)
    const definition = { id: manifest.id, html: module.default as PluginHtmlDefinition['html'] }
    assertPluginHtmlDefinition(definition)
    definitions.push(definition)
  }
  return definitions
}
