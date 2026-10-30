import {
  type CoreResourceBundle,
  createResourceBundleSnapshot,
  type DependencyResourceBundle,
  type Plugin,
  type PluginResourceBundle,
  type Resource,
  type ResourceBundle,
  type StoreItem,
} from '@lite-wiki/core'
import { getBarePackageName } from './dependencies.ts'
import type { BuildResourceEntry } from './resources.ts'

export type ResourceBundleBuildOptions = {
  dependencyVersions: Readonly<Record<string, string>>
  pluginDefinitions: readonly Plugin[]
}
export function toResources(entries: readonly BuildResourceEntry[]): Resource[] {
  return entries.map((entry) => ({
    id: entry.path,
    content: { mimeType: entry.type, data: entry.data },
    fields: { ...(entry.fields ?? {}) },
    readonly: true,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt
  }))
}

export function buildResourceBundleItems(
  entries: readonly BuildResourceEntry[],
  options: ResourceBundleBuildOptions
): StoreItem[] {
  const resources = toResources(entries)
  const dependencyAliases = collectDependencyAliases(entries)
  return createResourceBundleSnapshot(resources, (resource) =>
    resolveResourceBundle(resource, options.pluginDefinitions, dependencyAliases, options.dependencyVersions)
  )
}

function collectDependencyAliases(
  entries: readonly BuildResourceEntry[]
): ReadonlyMap<string, Readonly<Record<string, string>>> {
  const aliasesByPackage = new Map<string, Record<string, string>>()
  for (const entry of entries) {
    if (!entry.moduleAlias) continue
    const packageName = getBarePackageName(entry.moduleAlias)
    if (!packageName) continue
    const aliases = aliasesByPackage.get(packageName) ?? {}
    if (Object.hasOwn(aliases, entry.moduleAlias) && aliases[entry.moduleAlias] !== entry.path) {
      throw new Error('Dependency module alias conflict: ' + entry.moduleAlias)
    }
    aliases[entry.moduleAlias] = entry.path
    aliasesByPackage.set(packageName, aliases)
  }
  return aliasesByPackage
}

function resolveResourceBundle(
  resource: Resource,
  pluginDefinitions: readonly Plugin[],
  dependencyAliases: ReadonlyMap<string, Readonly<Record<string, string>>>,
  dependencyVersions: Readonly<Record<string, string>>
): ResourceBundle | null {
  if (resource.id.startsWith('$:/core/')) {
    return {
      id: '$:/core',
      readonly: true,
      bundleType: 'core',
      entries: []
    } as CoreResourceBundle
  }

  const plugin = pluginDefinitions.find((candidate) => resource.id.startsWith('$:/plugins/' + candidate.id + '/'))
  if (plugin) {
    return {
      id: '$:/plugins/' + plugin.id,
      readonly: true,
      bundleType: 'plugin',
      title: plugin.id,
      version: plugin.version,
      requires: plugin.requires ?? [],
      entries: []
    } as PluginResourceBundle
  }

  if (resource.id.startsWith('$:/dependencies/')) {
    const dependency = [...dependencyAliases.entries()].find(([, aliases]) =>
      Object.values(aliases).includes(resource.id),
    )
    if (dependency) {
      const [packageName, moduleAliases] = dependency
      const version = dependencyVersions[packageName]
      if (!version) throw new Error('Dependency version is missing: ' + packageName)
      return {
        id: '$:/dependencies/' + packageName,
        readonly: true,
        bundleType: 'dependency',
        title: packageName,
        version,
        moduleAliases,
        entries: []
      } as DependencyResourceBundle
    }
  }

  return null
}
