import fs from 'node:fs/promises'
import path from 'node:path'
import {normalizePath} from './paths.ts'
import type {DiscoveredPlugin, ModuleEntry} from './types.ts'

export async function collectModuleEntries(srcDir: string): Promise<ModuleEntry[]> {
  const absolutePaths = await collectSourceFiles(srcDir, new Set(['.ts', '.tsx']))
  return absolutePaths.map((absolutePath) => ({
    absolutePath,
    name: normalizePath(path.relative(srcDir, absolutePath)).replace(/\.tsx?$/, ''),
  }))
}

export async function collectPluginManifests(srcDir: string): Promise<DiscoveredPlugin[]> {
  const pluginsDir = path.join(srcDir, 'plugins')
  let pluginDirs: string[] = []
  try {
    const entries = await fs.readdir(pluginsDir, {withFileTypes: true})
    pluginDirs = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(pluginsDir, entry.name))
  } catch {
    return []
  }

  const manifests: DiscoveredPlugin[] = []
  for (const pluginDir of pluginDirs) {
    const manifestPath = path.join(pluginDir, 'plugin.json')
    try {
      const raw = await fs.readFile(manifestPath, 'utf8')
      const manifest = JSON.parse(raw)
      manifests.push({
        id: manifest.id,
        dir: pluginDir,
        modulePathPrefix: `$:/${normalizePath(path.relative(srcDir, pluginDir))}/`,
        runtimeDependencies: manifest.runtimeDependencies ?? [],
      })
    } catch {
      // plugin dir has no valid plugin.json — skip
    }
  }

  return manifests
}

export async function collectResourceFiles(srcDir: string, resourceTypes: ReadonlyMap<string, string>): Promise<string[]> {
  return collectSourceFiles(srcDir, new Set(resourceTypes.keys()))
}

async function collectSourceFiles(directory: string, allowedExtensions: Set<string>): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  const collected: string[] = []

  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name)

    if (entry.isDirectory()) {
      collected.push(...await collectSourceFiles(absolutePath, allowedExtensions))
      continue
    }

    if (!entry.isFile()) {
      continue
    }

    if (entry.name.endsWith('.d.ts')) {
      continue
    }

    const extension = path.extname(entry.name)
    if (allowedExtensions.has(extension)) {
      collected.push(path.normalize(absolutePath))
    }
  }

  return collected.sort((a, b) => a.localeCompare(b))
}
