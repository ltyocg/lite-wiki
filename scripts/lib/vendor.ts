import path from 'node:path'
import {toVirtualPath} from './paths.ts'
import type {LiteWikiComponent, LiteWikiImportAliases, ModuleEntry} from './types.ts'

export const vendorNamespace = '_deps'
export const vendorChunkDirectory = `${vendorNamespace}/chunks`
export const importMapVirtualPath = toVirtualPath(`${vendorNamespace}/importmap.json`)

const reactVendors = [
  {specifier: 'react', entryName: `${vendorNamespace}/react`, sourceFile: 'scripts/vendor/react.ts'},
  {specifier: 'react/jsx-runtime', entryName: `${vendorNamespace}/react/jsx-runtime`, sourceFile: 'scripts/vendor/react-jsx-runtime.ts'},
  {specifier: 'react-dom/client', entryName: `${vendorNamespace}/react-dom/client`, sourceFile: 'scripts/vendor/react-dom-client.ts'},
] as const

export function getVendorExternalSpecifiers(): string[] {
  return reactVendors.map((vendor) => vendor.specifier)
}

export function collectVendorEntries(rootDir: string): ModuleEntry[] {
  return reactVendors.map((vendor) => ({
    absolutePath: path.join(rootDir, vendor.sourceFile),
    name: vendor.entryName,
  }))
}

export function createVendorImportAliases(): LiteWikiImportAliases {
  return Object.fromEntries(
    reactVendors.map((vendor) => [vendor.specifier, toVirtualPath(`${vendor.entryName}.js`)]),
  )
}

export function createImportMapComponent(importAliases: LiteWikiImportAliases): LiteWikiComponent {
  return {
    path: importMapVirtualPath,
    type: 'application/json',
    text: JSON.stringify(importAliases),
  }
}
