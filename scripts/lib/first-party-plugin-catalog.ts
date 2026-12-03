import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadPluginPackageSync } from '../../packages/plugin-cli/src/plugin-package.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))

function load(directory: string) {
  return loadPluginPackageSync(path.join(root, 'plugins', directory), root)
}

export const defaultFirstPartyPluginRoots = ['loading', 'noscript', 'wiki-ui'].map(load)

export const availableFirstPartyPlugins = [
  ...defaultFirstPartyPluginRoots,
  ...['css-modules', 'wiki-domain', 'react', 'mdx', 'minimal-ui', 'tiddlywiki-ui'].map(load)
]
