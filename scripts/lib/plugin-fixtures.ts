import type { PluginManifest } from '@lite-wiki/core'
import { loadPluginPackageSync, projectPluginManifest } from '../../packages/plugin-cli/src/plugin-package.ts'

export function createPluginManifest(
  id: string,
  options: Omit<Partial<PluginManifest>, 'entry'> = {}
): PluginManifest & { entry: string } {
  return { id, version: '1.0.0', entry: '$:/plugins/' + id + '/index.js', pluginDependencies: [], ...options }
}

export function packageManifest(directory: string): PluginManifest {
  return projectPluginManifest(loadPluginPackageSync('plugins/' + directory, process.cwd()).manifest)
}
