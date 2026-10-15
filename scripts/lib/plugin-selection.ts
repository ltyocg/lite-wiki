import { type ApplicationPluginDefinition, assertPluginId } from '../../src/kernel/index.ts'
import type { ApplicationPluginReference } from '../../src/plugins/application-manifests.ts'
import {
  availableFirstPartyPluginReferences,
  firstPartyPluginReferences,
} from '../../src/plugins/application-manifests.ts'
import { getPluginDirectoryName } from './plugin-build-definition.ts'

export function resolveFirstPartyPluginDefinitions(
  requestedNames?: readonly string[],
): readonly ApplicationPluginDefinition[] {
  return resolveFirstPartyPluginReferences(requestedNames).map(({ definition }) => definition)
}

export function resolveFirstPartyPluginReferences(
  requestedNames?: readonly string[],
): readonly ApplicationPluginReference[] {
  if (!requestedNames || requestedNames.length === 0) return firstPartyPluginReferences

  const referencesByName = new Map<string, ApplicationPluginReference>()
  for (const reference of availableFirstPartyPluginReferences) {
    const { definition } = reference
    assertPluginId(definition.id)
    referencesByName.set(definition.id, reference)
    const directoryName = getPluginDirectoryName(reference.sourceUrl)
    const previousReference = referencesByName.get(directoryName)
    if (previousReference && previousReference.definition.id !== definition.id) {
      throw new Error(`插件目录名重复：${directoryName}`)
    }
    referencesByName.set(directoryName, reference)
  }

  const selectedIds = new Set<string>()
  const visitingIds = new Set<string>()
  const visit = (name: string, chain: readonly string[]) => {
    const reference = referencesByName.get(name)
    if (!reference) {
      throw new Error(
          `未知插件：${name}。可选插件：${availableFirstPartyPluginReferences
          .map((candidate) => getPluginDirectoryName(candidate.sourceUrl))
          .join(', ')}`,
      )
    }
    const definition = reference.definition
    if (selectedIds.has(definition.id)) return
    if (visitingIds.has(definition.id)) {
      throw new Error(`插件依赖存在循环：${[...chain, definition.id].join(' -> ')}`)
    }

    visitingIds.add(definition.id)
    for (const dependencyId of definition.requires ?? []) visit(dependencyId, [...chain, definition.id])
    visitingIds.delete(definition.id)
    selectedIds.add(definition.id)
  }

  for (const name of requestedNames) {
    const normalizedName = name.trim()
    if (normalizedName === '') throw new Error('插件名称不能为空。')
    visit(normalizedName, [])
  }

  const selectedReferences = availableFirstPartyPluginReferences.filter((reference) =>
    selectedIds.has(reference.definition.id),
  )
  const shellDefinitions = selectedReferences.filter(({ definition }) => definition.shell)
  if (shellDefinitions.length === 0) {
    throw new Error('当前插件组合没有 Application Shell，无法生成可启动的 LiteWiki HTML。')
  }
  if (shellDefinitions.length > 1) {
    throw new Error(
      `当前插件组合包含多个 Application Shell：${shellDefinitions.map(({ definition }) => definition.id).join(', ')}`,
    )
  }

  return selectedReferences
}
