import type { ApplicationPluginDefinition } from '../../src/kernel/index.ts'
import {
  availableFirstPartyPluginDefinitions,
  firstPartyPluginDefinitions,
} from '../../src/plugins/application-manifests.ts'

export function resolveFirstPartyPluginDefinitions(
  requestedNames?: readonly string[],
): readonly ApplicationPluginDefinition[] {
  if (!requestedNames || requestedNames.length === 0) return firstPartyPluginDefinitions

  const definitionsByName = new Map<string, ApplicationPluginDefinition>()
  for (const definition of availableFirstPartyPluginDefinitions) {
    definitionsByName.set(definition.id, definition)
    definitionsByName.set(getPluginDirectoryName(definition.entry), definition)
  }

  const selectedIds = new Set<string>()
  const visitingIds = new Set<string>()
  const visit = (name: string, chain: readonly string[]) => {
    const definition = definitionsByName.get(name)
    if (!definition) {
      throw new Error(
        `未知插件：${name}。可选插件：${availableFirstPartyPluginDefinitions
          .map((plugin) => getPluginDirectoryName(plugin.entry))
          .join(', ')}`,
      )
    }
    if (selectedIds.has(definition.id)) return
    if (visitingIds.has(definition.id)) {
      throw new Error(`插件依赖存在循环：${[...chain, definition.id].join(' -> ')}`)
    }

    visitingIds.add(definition.id)
    for (const dependencyId of Object.keys(definition.requires ?? {})) visit(dependencyId, [...chain, definition.id])
    visitingIds.delete(definition.id)
    selectedIds.add(definition.id)
  }

  for (const name of requestedNames) {
    const normalizedName = name.trim()
    if (normalizedName === '') throw new Error('插件名称不能为空。')
    visit(normalizedName, [])
  }

  const selectedDefinitions = availableFirstPartyPluginDefinitions.filter((definition) =>
    selectedIds.has(definition.id),
  )
  const shellDefinitions = selectedDefinitions.filter((definition) => definition.shell)
  if (shellDefinitions.length === 0) {
    throw new Error('当前插件组合没有 Application Shell，无法生成可启动的 LiteWiki HTML。')
  }
  if (shellDefinitions.length > 1) {
    throw new Error(`当前插件组合包含多个 Application Shell：${shellDefinitions.map((plugin) => plugin.id).join(', ')}`)
  }

  return selectedDefinitions
}

function getPluginDirectoryName(entry: string): string {
  const match = /^lw:\/\/system\/plugins\/([^/]+)\//.exec(entry)
  if (!match) throw new Error(`插件入口不是有效的系统插件地址：${entry}`)
  return match[1]
}
