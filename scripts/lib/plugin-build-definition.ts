import {
  assertPluginHtmlDefinition,
  assertPreviewContentTypes,
  assertPreviewImportResolvers,
  type PluginHtmlDefinition
} from '@lite-wiki/core'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { getThirdPartyDependencies } from '../../packages/plugin-cli/src/build/dependencies.ts'
import { type BuildPluginDefinition, normalizePath } from '../../packages/plugin-cli/src/build/paths.ts'
import { loadPluginPackageSync } from '../../packages/plugin-cli/src/plugin-package.ts'
import type { ApplicationPluginReference } from './first-party-plugin-catalog.ts'

export function resolveBuildPluginDefinitions(
  pluginReferences: readonly ApplicationPluginReference[],
  root: string
): readonly BuildPluginDefinition[] {
  let dependencyResolverOwner: string | undefined
  const ids = new Set<string>()
  const importResolverOwners = new Map<string, string>()
  const importResolvers: string[] = []
  const contentTypeOwners = new Map<string, string>()
  const contentTypes: { contentType: string }[] = []
  const definitions = pluginReferences.map((reference) => {
    const sourceFile = fileURLToPath(reference.sourceUrl)
    const pkg = loadPluginPackageSync(path.dirname(path.dirname(sourceFile)), root)
    if (ids.has(pkg.manifest.id)) throw new Error('Duplicate Plugin ID: ' + pkg.manifest.id)
    ids.add(pkg.manifest.id)
    if (pkg.manifest.dependencyResolver !== undefined && dependencyResolverOwner !== undefined) {
      throw new Error(
        'Duplicate Plugin dependency resolver: ' +
          pkg.manifest.id +
          ' (' +
          dependencyResolverOwner +
          ' already declares one)'
      )
    }
    if (pkg.manifest.dependencyResolver !== undefined) dependencyResolverOwner = pkg.manifest.id
    for (const name of pkg.manifest.importResolvers ?? []) {
      if (importResolverOwners.has(name)) {
        throw new Error(
          'Duplicate Plugin import resolver name: ' +
            name +
            ' (' +
            importResolverOwners.get(name) +
            ', ' +
            pkg.manifest.id +
            ')'
        )
      }
      importResolverOwners.set(name, pkg.manifest.id)
      importResolvers.push(name)
    }
    for (const entry of pkg.manifest.contentTypes ?? []) {
      if (contentTypeOwners.has(entry.contentType)) {
        throw new Error(
          'Duplicate Plugin content type: ' +
            entry.contentType +
            ' (' +
            contentTypeOwners.get(entry.contentType) +
            ', ' +
            pkg.manifest.id +
            ')'
        )
      }
      contentTypeOwners.set(entry.contentType, pkg.manifest.id)
      contentTypes.push(entry)
    }
    return {
      ...pkg.manifest,
      dependencies: getThirdPartyDependencies(pkg.packageJson.dependencies, root),
      sourceDirectory: getPluginSourceDirectory(reference.sourceUrl, root),
      contentTypeSources: pkg.contentTypeSources,
      ...(pkg.dependencyResolverSource ? { dependencyResolverSource: pkg.dependencyResolverSource } : {}),
      packageDirectory: pkg.directory,
      browserEntries: pkg.browserEntries,
      ...(pkg.buildEntry ? { buildEntry: pkg.buildEntry } : {}),
      ...(pkg.htmlEntry ? { htmlEntry: pkg.htmlEntry } : {})
    }
  })
  // 名称 pattern 校验复用 Core 的规则，保证构建期与运行时一致。
  assertPreviewImportResolvers(importResolvers)
  assertPreviewContentTypes(contentTypes)
  return definitions
}

export function getPluginSourceDirectory(sourceUrl: string, root: string): string {
  const file = fileURLToPath(sourceUrl)
  if (path.basename(file) !== 'index.ts') throw new Error('插件源码入口必须命名为 index.ts：' + file)
  const directory = normalizePath(path.relative(root, path.dirname(file)))
  if (!/^plugins\/[^/]+\/src$/.test(directory)) throw new Error('插件源码必须位于 plugins/<plugin>/src：' + file)
  return directory
}

export function getPluginDirectoryName(sourceUrl: string): string {
  return path.basename(path.dirname(path.dirname(fileURLToPath(sourceUrl))))
}

export async function loadBuildHtmlDefinitions(
  references: readonly ApplicationPluginReference[]
): Promise<readonly PluginHtmlDefinition[]> {
  const definitions: PluginHtmlDefinition[] = []
  for (const reference of references) {
    if (!reference.package.htmlEntry) continue
    const module = await import(pathToFileURL(reference.package.htmlEntry).href + '?html=' + Date.now())
    const definition = { id: reference.definition.id, html: module.default }
    assertPluginHtmlDefinition(definition)
    definitions.push(definition)
  }
  return definitions
}
