import { createPluginResourcePath, type LiteWikiPlugin } from '@lite-wiki/core'
import {
  type ApplicationLocaleManifest,
  type ApplicationManifest,
  applicationManifestPath,
  type ApplicationPluginDefinition,
  assertPluginId,
} from '@lite-wiki/core/build'
import type { BuildResourceEntry } from '../../packages/plugin-cli/src/build/types.ts'
import { firstPartyPluginDefinitions } from './first-party-plugin-catalog.ts'

export function createApplicationManifest(
  components: readonly BuildResourceEntry[],
  pluginDefinitions: readonly ApplicationPluginDefinition[] = firstPartyPluginDefinitions,
): ApplicationManifest {
  assertPluginDefinitions(pluginDefinitions)
  const locales: ApplicationLocaleManifest[] = []
  const pluginIds = new Set(pluginDefinitions.map((plugin) => plugin.id))
  for (const component of components) {
    const pluginId = [...pluginIds].find((id) => component.path.startsWith(`$:/plugins/${id}/locales/`))
    if (!pluginId) continue
    const locale = component.path.slice(`$:/plugins/${pluginId}/locales/`.length).match(/^([^/]+)\.json$/i)?.[1]
    if (!locale) continue
    locales.push({
      locale,
      namespace: pluginId,
      path: component.path,
      pluginId,
    })
  }

  const shellPlugin = pluginDefinitions.find((plugin) => plugin.shell === true)
  if (!shellPlugin) throw new Error('第一方插件定义中未找到应用 Shell。')

  return {
    assets: pluginDefinitions.flatMap((plugin) =>
      (plugin.assets ?? []).map((asset) => ({ ...asset, pluginId: plugin.id })),
    ),
    locales,
    plugins: pluginDefinitions.map(createPluginManifest),
    schemaVersion: 1,
    shell: {
      entry: createPluginResourcePath(shellPlugin.id, 'layout.js'),
      pluginId: shellPlugin.id,
    },
  }
}

export { applicationManifestPath }

function assertPluginDefinitions(pluginDefinitions: readonly ApplicationPluginDefinition[]): void {
  const pluginIds = new Set<string>()
  for (const plugin of pluginDefinitions) {
    assertPluginId(plugin.id)
    if (pluginIds.has(plugin.id)) {
      throw new Error(`插件 ID 重复：${plugin.id}`)
    }
    pluginIds.add(plugin.id)
    for (const dependencyId of plugin.requires ?? []) assertPluginId(dependencyId)

    const resourcePrefix = `$:/plugins/${plugin.id}/`
    for (const asset of plugin.assets ?? []) {
      if (!asset.path.startsWith(resourcePrefix)) {
        throw new Error(`插件资源不属于插件资源路径 ${plugin.id}：${asset.path}`)
      }
    }
  }
}

function createPluginManifest(plugin: ApplicationPluginDefinition) {
  const {
    activate: _activate,
    assets: _assets,
    deactivate: _deactivate,
    register: _register,
    shell: _shell,
    workers: _workers,
    ...manifest
  } = plugin as ApplicationPluginDefinition & Pick<Partial<LiteWikiPlugin>, 'activate' | 'deactivate' | 'register'>
  return {
    ...manifest,
    entry: createPluginResourcePath(plugin.id, 'index.js'),
  }
}
