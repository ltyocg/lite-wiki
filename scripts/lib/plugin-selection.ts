import { planPluginActivation, type PluginManifest, requireApplicationUI } from '@lite-wiki/core'
import path from 'node:path'
import type { LoadedPluginPackage } from '../../packages/plugin-cli/src/plugin-package.ts'
import { availableFirstPartyPlugins, defaultFirstPartyPluginRoots } from './first-party-plugin-catalog.ts'

export function resolveFirstPartyPluginDefinitions(requested?: readonly string[]): readonly PluginManifest[] {
  return resolveFirstPartyPlugins(requested).map(({ manifest }) => manifest)
}

export function resolveFirstPartyPlugins(requested?: readonly string[]): readonly LoadedPluginPackage[] {
  const byName = new Map<string, LoadedPluginPackage>()
  for (const pkg of availableFirstPartyPlugins) {
    byName.set(pkg.manifest.id, pkg)
    byName.set(path.basename(pkg.directory), pkg)
  }
  const roots = requested?.length
    ? requested.map((name) => {
        const pkg = byName.get(name.trim())
        if (!pkg) throw new Error('未知插件：' + name)
        return pkg
      })
    : defaultFirstPartyPluginRoots
  return collectApplicationPlugins(roots)
}

export function collectApplicationPlugins(roots: readonly LoadedPluginPackage[]): readonly LoadedPluginPackage[] {
  const available = new Map([...availableFirstPartyPlugins, ...roots].map((pkg) => [pkg.manifest.id, pkg]))
  const packages = [...available.values()]
  const activation = planPluginActivation(
    packages.map(({ manifest }) => manifest),
    roots.map(({ manifest }) => manifest.id)
  )
  requireApplicationUI(activation)
  const enabled = new Set(activation.map(({ id }) => id))
  return packages.filter(({ manifest }) => enabled.has(manifest.id))
}
