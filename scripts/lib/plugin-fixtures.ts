import type { PluginManifest } from '@lite-wiki/core'
import { loadPluginPackageSync, projectPluginManifest } from '../../tools/plugin-cli/src/plugin-package.ts'

export function createPluginManifest(id: string, options: Omit<Partial<PluginManifest>, 'activate'> = {}) {
  return { id, version: '1.0.0', activate: '$:/plugins/' + id + '/lifecycle.js', pluginDependencies: [], ...options }
}

export function packageManifest(directory: string) {
  return projectPluginManifest(loadPluginPackageSync('plugins/' + directory, process.cwd()).manifest)
}
