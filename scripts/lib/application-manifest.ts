import {
  type ApplicationLocaleManifest,
  type ApplicationManifest,
  applicationManifestPath,
  type ApplicationPluginDefinition,
} from '../../src/kernel/index.ts'
import { firstPartyPluginDefinitions } from '../../src/plugins/application-manifests.ts'
import type { LiteWikiComponent } from './types.ts'

export function createApplicationManifest(
  components: readonly LiteWikiComponent[],
  pluginDefinitions: readonly ApplicationPluginDefinition[] = firstPartyPluginDefinitions,
): ApplicationManifest {
  const locales: ApplicationLocaleManifest[] = []
  const pluginIdsByDirectory = new Map(
    pluginDefinitions.map((plugin) => [getPluginDirectoryName(plugin.entry), plugin.id]),
  )
  for (const component of components) {
    const match = component.path.match(/^lw:\/\/system\/plugins\/([^/]+)\/locales\/([^/]+)\.json$/i)
    if (!match) continue
    const [, pluginName, locale] = match
    locales.push({
      locale,
      namespace: pluginName,
      path: component.path,
      pluginId: pluginIdsByDirectory.get(pluginName) ?? `lite-wiki.${pluginName}`,
    })
  }

  const shellPlugin = pluginDefinitions.find((plugin) => plugin.shell)
  if (!shellPlugin?.shell) throw new Error('第一方插件定义中未找到应用 Shell。')

  return {
    assets: pluginDefinitions.flatMap((plugin) =>
      (plugin.assets ?? []).map((asset) => ({ ...asset, pluginId: plugin.id })),
    ),
    kernelVersion: '1.0.0',
    locales,
    plugins: pluginDefinitions.map(({ assets: _assets, shell: _shell, ...plugin }) => plugin),
    schemaVersion: 1,
    shell: {
      ...shellPlugin.shell,
      pluginId: shellPlugin.id,
    },
  }
}

export { applicationManifestPath }

function getPluginDirectoryName(entry: string): string {
  const match = /^lw:\/\/system\/plugins\/([^/]+)\//.exec(entry)
  if (!match) throw new Error(`插件入口不是有效的系统插件地址：${entry}`)
  return match[1]
}
