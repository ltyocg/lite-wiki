import {
  type CoreResourceBundle,
  createResourceBundleSnapshot,
  dependencyChunkPrefix,
  dependencyChunksBundleId,
  type DependencyResourceBundle,
  isResourceBundle,
  type PluginResourceBundle,
  type Resource,
  type ResourceBundle,
  type StoreItem
} from '@lite-wiki/core'
import fs from 'node:fs/promises'
import path from 'node:path'
import { normalizePath } from './paths.ts'
import type { BuildResourceEntry } from './resources.ts'
import { getBarePackageName } from './source-cache.ts'

export type ResourceBundleBuildOptions = {
  dependencyVersions: Readonly<Record<string, string>>
  plugins: readonly Pick<PluginResourceBundle, 'manifest' | 'enabled'>[]
  moduleAliases?: Readonly<Record<string, string>>
}

/** 包 exports 决定公开说明符；源码文件名不承担公开 API 的寻址约定。 */
export async function collectPackageModuleAliases(
  packageDirectories: readonly string[],
  rootDirectory: string,
  pathMapper: (relativePath: string) => string,
  resourceIds: ReadonlySet<string>
): Promise<Readonly<Record<string, string>>> {
  const aliases: Record<string, string> = {}
  for (const directory of packageDirectories) {
    const pkg = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8')) as {
      name: string
      exports?: Record<string, string>
    }
    for (const [specifier, source] of Object.entries(pkg.exports ?? {})) {
      const resourceId = pathMapper(normalizePath(path.relative(rootDirectory, path.resolve(directory, source))))
      // Build Host 和纯类型导出不进入运行目录，因此也不发布对应别名。
      if (!resourceIds.has(resourceId)) continue
      const alias = specifier === '.' ? pkg.name : pkg.name + specifier.slice(1)
      if (Object.hasOwn(aliases, alias) && aliases[alias] !== resourceId) {
        throw new Error('Module alias conflict: ' + alias)
      }
      aliases[alias] = resourceId
    }
  }
  return aliases
}
export function toResources(entries: readonly BuildResourceEntry[]): Resource[] {
  return entries.map((entry) => ({
    id: entry.path,
    content: { mimeType: entry.type, data: entry.data },
    fields: { ...entry.fields },
    readonly: entry.writable === true ? undefined : true,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt
  }))
}

export function buildResourceBundleItems(
  entries: readonly BuildResourceEntry[],
  options: ResourceBundleBuildOptions
): StoreItem[] {
  const resources = toResources(entries)
  const dependencyAliases = collectModuleAliases(entries, options.moduleAliases)
  const declaredBundles = new Map<string, NonNullable<BuildResourceEntry['bundle']>>()
  for (const entry of entries) {
    if (!entry.bundle) continue
    const existing = declaredBundles.get(entry.path)
    if (existing && (existing.id !== entry.bundle.id || existing.bundleType !== entry.bundle.bundleType)) {
      throw new Error('Declared bundle conflict: ' + entry.path)
    }
    declaredBundles.set(entry.path, entry.bundle)
  }
  const pluginBundles = options.plugins.map(({ enabled, manifest }): PluginResourceBundle => ({
    id: '$:/plugins/' + manifest.id,
    readonly: true,
    bundleType: 'plugin',
    title: manifest.id,
    enabled,
    manifest: structuredClone(manifest),
    ...(dependencyAliases.has(manifest.id) ? { moduleAliases: dependencyAliases.get(manifest.id) } : {}),
    entries: []
  }))
  const snapshot = createResourceBundleSnapshot(resources, (resource) =>
    resolveResourceBundle(resource, declaredBundles, pluginBundles, dependencyAliases, options.dependencyVersions)
  )
  // 仅声明依赖或构建钩子的插件也需要交付 Manifest，即使没有运行时资源。
  const bundledIds = new Set(snapshot.filter(isResourceBundle).map(({ id }) => id))
  return [...snapshot, ...pluginBundles.filter(({ id }) => !bundledIds.has(id))]
}

function collectModuleAliases(
  entries: readonly BuildResourceEntry[],
  moduleAliases: Readonly<Record<string, string>> = {}
): ReadonlyMap<string, Readonly<Record<string, string>>> {
  const aliasesByPackage = new Map<string, Record<string, string>>()
  const aliases: [string, string][] = entries.flatMap((entry) =>
    entry.moduleAlias ? [[entry.moduleAlias, entry.path]] : []
  )
  for (const [moduleAlias, resourceId] of [...aliases, ...Object.entries(moduleAliases)]) {
    const packageName = getBarePackageName(moduleAlias)
    if (!packageName) continue
    const aliases = aliasesByPackage.get(packageName) ?? {}
    if (Object.hasOwn(aliases, moduleAlias) && aliases[moduleAlias] !== resourceId) {
      throw new Error('Module alias conflict: ' + moduleAlias)
    }
    aliases[moduleAlias] = resourceId
    aliasesByPackage.set(packageName, aliases)
  }
  return aliasesByPackage
}

function resolveResourceBundle(
  resource: Resource,
  declaredBundles: ReadonlyMap<string, NonNullable<BuildResourceEntry['bundle']>>,
  plugins: readonly PluginResourceBundle[],
  dependencyAliases: ReadonlyMap<string, Readonly<Record<string, string>>>,
  dependencyVersions: Readonly<Record<string, string>>
): ResourceBundle | null {
  if (resource.id.startsWith('$:/core/')) {
    return {
      id: '$:/core',
      readonly: true,
      bundleType: 'core',
      ...(dependencyAliases.has('@lite-wiki/core') ? { moduleAliases: dependencyAliases.get('@lite-wiki/core') } : {}),
      entries: []
    } as CoreResourceBundle
  }

  const plugin = plugins.find(({ id }) => resource.id.startsWith(id + '/'))
  if (plugin) return plugin

  if (resource.id.startsWith('$:/dependencies/')) {
    if (resource.id.startsWith(dependencyChunkPrefix)) {
      return {
        id: dependencyChunksBundleId,
        readonly: true,
        bundleType: 'dependency',
        title: 'Shared dependency chunks',
        version: '1',
        moduleAliases: {},
        entries: []
      } as DependencyResourceBundle
    }
    const dependency = [...dependencyAliases.entries()].find(([, aliases]) =>
      Object.values(aliases).includes(resource.id)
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
    throw new Error('Dependency resource has no bundle owner: ' + resource.id)
  }

  // 内容 Bundle 由条目显式声明；构建器不解释条目的领域分类。
  const declaredBundle = declaredBundles.get(resource.id)
  if (declaredBundle) {
    return { ...declaredBundle, entries: [] }
  }

  return null
}
