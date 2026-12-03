import type { PluginManifest } from '@lite-wiki/core'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { type LoadedPluginPackage, loadPluginPackageSync } from '../../packages/plugin-cli/src/plugin-package.ts'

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

export const defaultFirstPartyPluginRoots = ['loading', 'noscript', 'wiki-shell'].map(reference)

export const availableFirstPartyPluginReferences = [
  ...defaultFirstPartyPluginRoots,
  ...['css-modules', 'wiki-domain', 'react', 'mdx', 'minimal-shell', 'tiddlywiki-shell'].map(reference)
]

export const firstPartyShellDirectories = new Set(['wiki-shell', 'minimal-shell', 'tiddlywiki-shell'])
