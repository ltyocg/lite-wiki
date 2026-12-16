import {
  collectRequiredPlugins,
  planApplicationUIChoices,
  planPluginActivation,
  type PluginManifest
} from '@lite-wiki/core'
import type { LoadedPluginPackage } from '../../tools/plugin-cli/src/plugin-package.ts'
import {
  availableFirstPartyPlugins,
  defaultFirstPartyPluginRoots,
  resolveFirstPartyPlugin
} from './first-party-plugin-catalog.ts'

export function resolveFirstPartyPluginDefinitions(requested?: readonly string[]): readonly PluginManifest[] {
  return resolveFirstPartyPlugins(requested).map(({ manifest }) => manifest)
}

export function resolveFirstPartyPlugins(requested?: readonly string[]): readonly LoadedPluginPackage[] {
  const roots = requested?.length ? requested.map(resolveFirstPartyPlugin) : defaultFirstPartyPluginRoots
  return collectApplicationPlugins(roots)
}

export function collectApplicationPlugins(roots: readonly LoadedPluginPackage[]): readonly LoadedPluginPackage[] {
  const available = new Map(availableFirstPartyPlugins.map((pkg) => [pkg.manifest.id, pkg]))
  for (const pkg of roots) {
    const { id } = pkg.manifest
    const previous = available.get(id)
    if (previous && previous.directory !== pkg.directory) throw new Error('Duplicate Plugin ID: ' + id)
    available.set(id, pkg)
  }
  const selected = collectRequiredPlugins(
    [...available.values()].map(({ manifest }) => manifest),
    roots.map(({ manifest }) => manifest.id)
  )
  const activation = planPluginActivation(selected)
  planApplicationUIChoices(activation)
  return activation.map(({ id }) => available.get(id)!)
}
