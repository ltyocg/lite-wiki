import {toVirtualPath} from './paths.ts'
import type {DiscoveredPlugin, LiteWikiComponent, LiteWikiImportAliases, ModuleEntry} from './types.ts'

export const vendorNamespace = '_deps'
export const vendorChunkDirectory = `${vendorNamespace}/chunks`
export const importMapVirtualPath = toVirtualPath(`${vendorNamespace}/importmap.json`)
export const virtualVendorPrefix = 'virtual:vendor:'

export function getVendorExternalSpecifiers(plugins: DiscoveredPlugin[]): string[] {
  const specifiers = new Set<string>()
  for (const plugin of plugins) {
    for (const specifier of plugin.vendors ?? []) {
      specifiers.add(specifier)
    }
  }
  return [...specifiers]
}

export function collectVendorEntries(plugins: DiscoveredPlugin[]): ModuleEntry[] {
  return plugins.flatMap((plugin) =>
    (plugin.vendors ?? []).map((specifier) => ({
      absolutePath: `${virtualVendorPrefix}${specifier}`,
      name: `${vendorNamespace}/${plugin.id}/${specifier}`,
    })),
  )
}

export function createVendorImportAliases(plugins: DiscoveredPlugin[]): LiteWikiImportAliases {
  const aliases: LiteWikiImportAliases = {}
  for (const plugin of plugins) {
    for (const specifier of plugin.vendors ?? []) {
      aliases[specifier] = toVirtualPath(`${vendorNamespace}/${plugin.id}/${specifier}.js`)
    }
  }
  return aliases
}

export function createImportMapComponent(importAliases: LiteWikiImportAliases): LiteWikiComponent {
  return {
    path: importMapVirtualPath,
    type: 'application/json',
    text: JSON.stringify(importAliases),
  }
}