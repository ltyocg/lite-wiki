import type { PluginManifest, PluginWorker, StoreReader } from '@lite-wiki/core'
import { loadPluginPackageSync, projectPluginManifest } from '../../packages/plugin-cli/src/plugin-package.ts'

export function createPluginManifest(id: string, options: Partial<PluginManifest> = {}): PluginManifest {
  return { id, version: '1.0.0', entry: '$:/plugins/' + id + '/index.js', assets: [], workers: [], ...options }
}

export function packageManifest(directory: string): PluginManifest {
  return projectPluginManifest(loadPluginPackageSync('plugins/' + directory, process.cwd()).manifest)
}

export function previewWorker(store: StoreReader): PluginWorker {
  for (const bundle of store.listBundles()) {
    if ('manifest' in bundle) {
      const manifest = bundle.manifest as PluginManifest
      const worker = manifest.workers.find((worker) => worker.name === 'lite-wiki-preview')
      if (worker) return worker
    }
  }
  throw new Error('Preview Worker Manifest is missing from test Store.')
}
