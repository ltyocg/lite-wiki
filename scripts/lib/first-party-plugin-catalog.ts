import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type LiteWikiPackageJson,
  type LoadedPluginPackage,
  loadPluginPackageSync
} from '../../tools/plugin-cli/src/plugin-package.ts'

export function discoverFirstPartyPlugins(projectRoot: string) {
  const pluginsDirectory = path.resolve(projectRoot, 'plugins')
  const names = readdirSync(pluginsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort()
  const packages: LoadedPluginPackage[] = []
  const byName = new Map<string, LoadedPluginPackage>()

  for (const name of names) {
    const directory = path.join(pluginsDirectory, name)
    if (!declaresPlugin(directory)) continue
    const pkg = loadPluginPackageSync(directory, projectRoot)
    for (const alias of [name, pkg.manifest.id]) {
      const previous = byName.get(alias)
      if (previous && previous !== pkg) {
        throw new Error(`插件名称冲突：${alias}（${previous.directory}、${directory}）`)
      }
      byName.set(alias, pkg)
    }
    packages.push(pkg)
  }

  return {
    packages,
    resolve(name: string): LoadedPluginPackage {
      const pkg = byName.get(name.trim())
      if (!pkg) throw new Error(`未知插件：${name}`)
      return pkg
    }
  }
}

function declaresPlugin(directory: string): boolean {
  const packageJsonPath = path.join(directory, 'package.json')
  try {
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as LiteWikiPackageJson | null
    return packageJson?.liteWiki?.kind === 'plugin'
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw new Error(`无法读取工作区包声明：${packageJsonPath}`, { cause: error })
  }
}

const catalog = discoverFirstPartyPlugins(fileURLToPath(new URL('../../', import.meta.url)))

export const availableFirstPartyPlugins: readonly LoadedPluginPackage[] = catalog.packages
export const resolveFirstPartyPlugin = catalog.resolve
export const defaultFirstPartyPluginRoots = [
  '@lite-wiki/loading',
  '@lite-wiki/noscript',
  '@lite-wiki/worker-executor',
  '@lite-wiki/wiki-ui'
].map(resolveFirstPartyPlugin)
