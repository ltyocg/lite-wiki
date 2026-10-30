import type { PluginManifest } from '@lite-wiki/core'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadPluginPackageSync, type LoadedPluginPackage } from '../../packages/plugin-cli/src/plugin-package.ts'

export type ApplicationPluginReference = {
  definition: PluginManifest
  sourceUrl: string
  package: LoadedPluginPackage
}

const root = fileURLToPath(new URL('../../', import.meta.url))

function reference(directory: string): ApplicationPluginReference {
  const pkg = loadPluginPackageSync(path.join(root, 'plugins', directory), root)
  return { definition: pkg.manifest, sourceUrl: pathToFileURL(pkg.entryFile).href, package: pkg }
}

export const firstPartyPluginReferences = [
  'loading',
  'noscript',
  'css-modules',
  'wiki-domain',
  'document-organization',
  'react-refresh-transform',
  'preview',
  'workspace-ui',
].map(reference)

export const availableFirstPartyPluginReferences = [
  ...firstPartyPluginReferences,
  reference('minimal-shell'),
  reference('tiddlywiki-shell'),
]

export const firstPartyPluginDefinitions = firstPartyPluginReferences.map((item) => item.definition)
export const availableFirstPartyPluginDefinitions = availableFirstPartyPluginReferences.map((item) => item.definition)
