import { assertPluginHtmlDefinition, type PluginHtmlDefinition } from '@lite-wiki/core'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { importPluginHostModule } from '../../tools/plugin-cli/src/build/hooks.ts'
import { type BuildPluginDefinition } from '../../tools/plugin-cli/src/build/paths.ts'
import { createBuildDefinition } from '../../tools/plugin-cli/src/plugin-build.ts'
import type { LoadedPluginPackage } from '../../tools/plugin-cli/src/plugin-package.ts'

export function resolveBuildPluginDefinitions(
  packages: readonly LoadedPluginPackage[],
  _root: string
): readonly BuildPluginDefinition[] {
  const ids = new Set<string>()
  return packages.map((pkg) => {
    if (ids.has(pkg.manifest.id)) throw new Error('Duplicate Plugin ID: ' + pkg.manifest.id)
    ids.add(pkg.manifest.id)
    if (!/^plugins\/[^/]+\/src$/.test(pkg.sourceDirectory)) {
      throw new Error('插件源码必须位于 plugins/<plugin>/src：' + pkg.sourceRoot)
    }
    return createBuildDefinition(pkg)
  })
}

export async function loadBuildHtmlDefinitions(
  packages: readonly LoadedPluginPackage[]
): Promise<readonly PluginHtmlDefinition[]> {
  const definitions: PluginHtmlDefinition[] = []
  for (const { htmlEntry, manifest } of packages) {
    if (!htmlEntry) continue
    // 同进程内重复构建时按内容指纹区分模块实例；内容不变则复用，避免无限积累新模块。
    const fingerprint = createHash('sha1')
      .update(await fs.readFile(htmlEntry))
      .digest('hex')
      .slice(0, 16)
    const url = pathToFileURL(htmlEntry)
    url.searchParams.set('html', fingerprint)
    const module = await importPluginHostModule(url)
    const definition = { id: manifest.id, html: module.default as PluginHtmlDefinition['html'] }
    assertPluginHtmlDefinition(definition)
    definitions.push(definition)
  }
  return definitions
}
