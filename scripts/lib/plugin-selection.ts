import { planPluginActivation, type PluginManifest } from '@lite-wiki/core'
import {
  type ApplicationPluginReference,
  availableFirstPartyPluginReferences,
  defaultFirstPartyPluginRoots,
  firstPartyShellDirectories
} from './first-party-plugin-catalog.ts'
import { getPluginDirectoryName } from './plugin-build-definition.ts'

export function resolveFirstPartyPluginDefinitions(requested?: readonly string[]): readonly PluginManifest[] {
  return resolveFirstPartyPluginReferences(requested).map((item) => item.definition)
}

export function resolveFirstPartyPluginReferences(
  requested?: readonly string[]
): readonly ApplicationPluginReference[] {
  const byName = new Map<string, ApplicationPluginReference>()
  for (const reference of availableFirstPartyPluginReferences) {
    byName.set(reference.definition.id, reference)
    byName.set(getPluginDirectoryName(reference.sourceUrl), reference)
  }
  const roots = requested?.length
    ? requested.map((name) => {
      const reference = byName.get(name.trim())
      if (!reference) throw new Error('未知插件：' + name)
      return reference
    })
    : defaultFirstPartyPluginRoots
  const references = collectPluginReferences(roots)
  const shells = references.filter((item) => firstPartyShellDirectories.has(getPluginDirectoryName(item.sourceUrl)))
  if (shells.length !== 1) throw new Error('应用组合必须包含一个 Application Shell，当前数量：' + shells.length)
  return references
}

export function collectPluginReferences(
  roots: readonly ApplicationPluginReference[]
): readonly ApplicationPluginReference[] {
  const available = new Map(
    [...availableFirstPartyPluginReferences, ...roots].map((item) => [item.definition.id, item])
  )
  const references = [...available.values()]
  const activation = planPluginActivation(
    references.map(({ definition }) => definition),
    roots.map(({ definition }) => definition.id)
  )
  const enabled = new Set(activation.map(({ id }) => id))
  return references.filter(({ definition }) => enabled.has(definition.id))
}
