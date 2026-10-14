import {
  type ApplicationLocaleManifest,
  type ApplicationManifest,
  applicationManifestPath,
  type ApplicationPluginDefinition,
} from '../../src/kernel/index.ts'
import { firstPartyPluginDefinitions } from '../../src/plugins/application-manifests.ts'
import type { LiteWikiResourceEntry } from './types.ts'

export function createApplicationManifest(
  components: readonly LiteWikiResourceEntry[],
  pluginDefinitions: readonly ApplicationPluginDefinition[] = firstPartyPluginDefinitions,
): ApplicationManifest {
  assertPluginDefinitions(pluginDefinitions)
  const locales: ApplicationLocaleManifest[] = []
  const pluginIdsByResourceNamespace = new Map(pluginDefinitions.map((plugin) => [plugin.resourceNamespace, plugin.id]))
  for (const component of components) {
    const match = component.path.match(/^lw:\/\/system\/plugins\/([^/]+)\/locales\/([^/]+)\.json$/i)
    if (!match) continue
    const [, pluginName, locale] = match
    locales.push({
      locale,
      namespace: pluginName,
      path: component.path,
      pluginId: pluginIdsByResourceNamespace.get(pluginName) ?? `lite-wiki.${pluginName}`,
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
    plugins: pluginDefinitions.map(
      ({ assets: _assets, shell: _shell, sourceDirectory: _sourceDirectory, ...plugin }) => plugin,
    ),
    schemaVersion: 1,
    shell: {
      ...shellPlugin.shell,
      pluginId: shellPlugin.id,
    },
  }
}

export { applicationManifestPath }

function assertPluginDefinitions(pluginDefinitions: readonly ApplicationPluginDefinition[]): void {
  const resourceNamespaces = new Set<string>()
  for (const plugin of pluginDefinitions) {
    if (!/^[a-z][a-z0-9-]*$/.test(plugin.resourceNamespace)) {
      throw new Error(`插件资源命名空间格式非法：${plugin.resourceNamespace}`)
    }
    if (resourceNamespaces.has(plugin.resourceNamespace)) {
      throw new Error(`插件资源命名空间重复：${plugin.resourceNamespace}`)
    }
    resourceNamespaces.add(plugin.resourceNamespace)
    if (plugin.sourceDirectory.trim() === '' || plugin.sourceDirectory.includes('..')) {
      throw new Error(`插件源码目录格式非法：${plugin.sourceDirectory}`)
    }

    const resourcePrefix = `lw://system/plugins/${plugin.resourceNamespace}/`
    if (!plugin.entry.startsWith(resourcePrefix)) {
      throw new Error(`插件入口不属于资源命名空间 ${plugin.resourceNamespace}：${plugin.entry}`)
    }
    if (plugin.shell && !plugin.shell.entry.startsWith(resourcePrefix)) {
      throw new Error(`插件 Shell 入口不属于资源命名空间 ${plugin.resourceNamespace}：${plugin.shell.entry}`)
    }
    for (const asset of plugin.assets ?? []) {
      if (!asset.path.startsWith(resourcePrefix)) {
        throw new Error(`插件资源不属于资源命名空间 ${plugin.resourceNamespace}：${asset.path}`)
      }
    }
  }
}
