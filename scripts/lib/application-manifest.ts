import {type ApplicationLocaleManifest, type ApplicationManifest, applicationManifestPath} from '../../src/kernel/index.ts'
import {firstPartyPluginDefinitions} from '../../src/plugins/application-manifests.ts'
import type {LiteWikiComponent} from './types.ts'

export function createApplicationManifest(components: readonly LiteWikiComponent[]): ApplicationManifest {
  const locales: ApplicationLocaleManifest[] = []
  for (const component of components) {
    const match = component.path.match(/^lw:\/\/system\/plugins\/([^/]+)\/locales\/([^/]+)\.json$/i)
    if (!match) continue
    const [, pluginName, locale] = match
    locales.push({
      locale,
      namespace: pluginName,
      path: component.path,
      pluginId: `lite-wiki.${pluginName}`,
    })
  }

  const shellPlugin = firstPartyPluginDefinitions.find((plugin) => plugin.shell)
  if (!shellPlugin?.shell) throw new Error('第一方插件定义中未找到应用 Shell。')

  return {
    assets: firstPartyPluginDefinitions.flatMap((plugin) =>
      (plugin.assets ?? []).map((asset) => ({ ...asset, pluginId: plugin.id })),
    ),
    kernelVersion: '1.0.0',
    locales,
    plugins: firstPartyPluginDefinitions.map(({ assets: _assets, shell: _shell, ...plugin }) => plugin),
    schemaVersion: 1,
    shell: {
      ...shellPlugin.shell,
      pluginId: shellPlugin.id,
    },
  }
}

export { applicationManifestPath }
