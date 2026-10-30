import type { PluginManifest } from '@lite-wiki/core'
import { classifyPackage } from '../../packages/plugin-cli/src/build/dependencies.ts'
import {
  type ApplicationPluginReference,
  availableFirstPartyPluginReferences,
  firstPartyPluginReferences,
} from './first-party-plugin-catalog.ts'
import { getPluginDirectoryName } from './plugin-build-definition.ts'

/** 应用组合显式列出活动 provider；包的代码依赖闭包另行收集。 */
const compositions: Readonly<Record<string, readonly string[]>> = {
  'workspace-ui': [
    'css-modules',
    'wiki-domain',
    'document-organization',
    'react-refresh-transform',
    'preview',
    'workspace-ui',
  ],
  'minimal-shell': ['minimal-shell'],
  'tiddlywiki-shell': ['wiki-domain', 'document-organization', 'tiddlywiki-shell'],
}

export function resolveFirstPartyPluginDefinitions(requested?: readonly string[]): readonly PluginManifest[] {
  return resolveFirstPartyPluginReferences(requested).map((item) => item.definition)
}

export function resolveFirstPartyPluginReferences(
  requested?: readonly string[],
): readonly ApplicationPluginReference[] {
  if (!requested?.length) return firstPartyPluginReferences
  const byName = new Map<string, ApplicationPluginReference>()
  for (const reference of availableFirstPartyPluginReferences) {
    byName.set(reference.definition.id, reference)
    byName.set(getPluginDirectoryName(reference.sourceUrl), reference)
  }
  const selected = new Set<string>()
  for (const name of requested) {
    const reference = byName.get(name.trim())
    if (!reference) throw new Error('未知插件：' + name)
    const directory = getPluginDirectoryName(reference.sourceUrl)
    for (const requirement of compositions[directory] ?? [directory])
      selected.add(byName.get(requirement)!.definition.id)
  }
  const references = availableFirstPartyPluginReferences.filter((item) => selected.has(item.definition.id))
  const shells = references.filter((item) => Object.hasOwn(compositions, getPluginDirectoryName(item.sourceUrl)))
  if (shells.length !== 1) throw new Error('应用组合必须包含一个 Application Shell，当前数量：' + shells.length)
  return references
}

export function collectPluginReferences(
  enabled: readonly ApplicationPluginReference[],
  root: string,
): readonly ApplicationPluginReference[] {
  const available = new Map(availableFirstPartyPluginReferences.map((item) => [item.definition.id, item]))
  const selected = new Map<string, ApplicationPluginReference>()
  const visit = (item: ApplicationPluginReference) => {
    if (selected.has(item.definition.id)) return
    selected.set(item.definition.id, item)
    for (const id of Object.keys(item.package.packageJson.dependencies ?? {})) {
      if (classifyPackage(id, root) !== 'plugin') continue
      const dependency = available.get(id)
      if (!dependency) throw new Error('插件代码依赖未在构建目录中声明：' + id)
      visit(dependency)
    }
  }
  for (const item of enabled) visit(item)
  return [...selected.values()]
}
