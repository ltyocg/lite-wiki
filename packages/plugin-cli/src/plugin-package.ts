import {
  assertPluginHtmlContributions,
  assertPluginId,
  isPluginId,
  type Plugin,
  type PluginDependencyList,
} from '@lite-wiki/core'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { classifyPackage } from './build/dependencies.ts'

export type LiteWikiPackageJson = {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  exports?: Record<string, unknown>
  liteWiki?: { kind?: unknown }
  name?: unknown
  scripts?: Record<string, unknown>
  type?: unknown
  version?: unknown
}

export type LoadedPluginPackage = {
  directory: string
  entryFile: string
  packageJson: LiteWikiPackageJson
  packageJsonPath: string
  plugin: Plugin
  sourceDirectory: string
  sourceRoot: string
}

export type PluginCheckResult = {
  errors: string[]
  package: LoadedPluginPackage | null
  warnings: string[]
}

export async function loadPluginPackage(directory: string, projectRoot = process.cwd()): Promise<LoadedPluginPackage> {
  const packageDirectory = resolvePluginDirectory(directory, projectRoot)
  const resolvedProjectRoot = await resolvePluginProjectRoot(packageDirectory, projectRoot)
  const packageJsonPath = path.join(packageDirectory, 'package.json')
  const entryFile = path.join(packageDirectory, 'src', 'index.ts')
  const sourceRoot = path.join(packageDirectory, 'src')

  const packageJson = await readPackageJson(packageJsonPath)
  // Node 的 ESM 加载器按 URL 缓存模块，追加时间戳强制每次检查都重新执行入口，否则改完代码仍会看到旧结果。
  const module = await import(`${pathToFileURL(entryFile).href}?liteWikiPlugin=${Date.now()}`)
  const plugin = module.default as Plugin
  assertPluginModule(plugin, entryFile)

  const relativeSourceDirectory = normalizePath(path.relative(resolvedProjectRoot, sourceRoot))
  return {
    directory: packageDirectory,
    entryFile,
    packageJson,
    packageJsonPath,
    plugin,
    sourceDirectory: relativeSourceDirectory,
    sourceRoot
  }
}

export async function inspectPluginPackage(directory: string, projectRoot = process.cwd()): Promise<PluginCheckResult> {
  const errors: string[] = []
  const warnings: string[] = []
  let loadedPackage: LoadedPluginPackage | null = null
  const packageDirectory = resolvePluginDirectory(directory, projectRoot)
  const resolvedProjectRoot = await resolvePluginProjectRoot(packageDirectory, projectRoot)
  const packageJsonPath = path.join(packageDirectory, 'package.json')

  try {
    loadedPackage = await loadPluginPackage(packageDirectory, resolvedProjectRoot)
  } catch (error) {
    errors.push(formatError(error))
  }

  let packageJson: LiteWikiPackageJson | null = null
  try {
    packageJson = await readPackageJson(packageJsonPath)
  } catch (error) {
    errors.push(formatError(error))
  }

  if (!packageJson) return { errors: dedupe(errors), package: loadedPackage, warnings }

  if (packageJson.type !== 'module') errors.push('package.json must declare "type": "module".')
  if (packageJson.liteWiki?.kind !== 'plugin') {
    errors.push('package.json must declare "liteWiki": { "kind": "plugin" }.')
  }
  if (!packageJson.devDependencies?.['@lite-wiki/plugin-cli']) {
    errors.push('Plugins must declare @lite-wiki/plugin-cli in devDependencies.')
  }
  if (packageJson.scripts?.check !== 'lite-wiki-plugin check .') {
    warnings.push('Consider setting scripts.check to "lite-wiki-plugin check .".')
  }
  if (packageJson.scripts?.build !== 'lite-wiki-plugin build .') {
    warnings.push('Consider setting scripts.build to "lite-wiki-plugin build .".')
  }
  if (packageJson.exports?.['.'] !== './src/index.ts') {
    errors.push('package.json exports["."] must point to "./src/index.ts".')
  }
  if (typeof packageJson.name !== 'string' || !isPluginId(packageJson.name)) {
    errors.push('package.json name must be a valid npm package name plugin ID (name or @scope/name).')
  }
  if (!packageJson.dependencies?.['@lite-wiki/core']) {
    errors.push('Plugins must declare @lite-wiki/core in dependencies.')
  }

  if (!loadedPackage) return { errors: dedupe(errors), package: loadedPackage, warnings }

  const { plugin } = loadedPackage
  if (packageJson.name !== plugin.id) {
    errors.push(`package.json name does not match plugin id: ${String(packageJson.name)} !== ${plugin.id}`)
  }
  if (!isPluginId(plugin.id)) {
    errors.push(`Invalid plugin ID: ${plugin.id}`)
  }
  if (typeof plugin.version !== 'string' || plugin.version.trim() === '') {
    errors.push(`Plugin ${plugin.id} must declare a non-empty version.`)
  }
  if (typeof plugin.register !== 'function') {
    errors.push(`Plugin ${plugin.id} must provide a register function.`)
  }
  validateDependencies(plugin.id, plugin.requires, packageJson.dependencies, resolvedProjectRoot, errors)
  validateAssets(plugin.id, plugin.assets, errors)
  try {
    assertPluginHtmlContributions(plugin)
  } catch (error) {
    errors.push(formatError(error))
  }

  const expectedSourceDirectory = path.join(packageDirectory, 'src')
  if (path.resolve(loadedPackage.sourceRoot) !== path.resolve(expectedSourceDirectory)) {
    errors.push('Plugin source must live in the plugin package src directory with entry src/index.ts.')
  }

  const layoutFiles = ['layout.ts', 'layout.tsx'].map((fileName) => path.join(loadedPackage.sourceRoot, fileName))
  const layoutFile = await firstExistingFile(layoutFiles)
  if (plugin.shell === true && !layoutFile) {
    errors.push(`Shell plugin is missing ${path.relative(loadedPackage.directory, layoutFiles[0])} or layout.tsx.`)
  }
  if (plugin.shell !== true && layoutFile) {
    warnings.push(
      'Non-shell plugin contains layout.ts or layout.tsx; it will not be used as an Application Shell during build.'
    )
  }

  return { errors: dedupe(errors), package: loadedPackage, warnings: dedupe(warnings) }
}

export async function createPluginPackage(options: {
  directory?: string
  pluginId: string
  projectRoot?: string
  shell?: boolean
}): Promise<LoadedPluginPackage> {
  const projectRoot = options.projectRoot ?? process.cwd()
  assertPluginId(options.pluginId)
  const defaultDirectory = path.join(projectRoot, 'plugins', getPluginName(options.pluginId))
  const directory = path.resolve(projectRoot, options.directory ?? defaultDirectory)
  const existingEntries = await readDirectoryEntries(directory)
  if (existingEntries.length > 0) {
    throw new Error(`Target plugin directory is not empty, refusing to overwrite: ${directory}`)
  }

  const packageJson = {
    name: options.pluginId,
    version: '0.1.0',
    type: 'module',
    liteWiki: {
      kind: 'plugin'
    },
    exports: {
      '.': './src/index.ts'
    },
    scripts: {
      check: 'lite-wiki-plugin check .',
      build: 'lite-wiki-plugin build .'
    },
    dependencies: {
      '@lite-wiki/core': 'workspace:*'
    },
    devDependencies: {
      '@lite-wiki/plugin-cli': '^0.1.0'
    }
  }
  const indexSource = createIndexSource(options.pluginId, options.shell === true)
  await fs.mkdir(path.join(directory, 'src'), { recursive: true })
  await fs.writeFile(path.join(directory, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8')
  await fs.writeFile(path.join(directory, 'src', 'index.ts'), indexSource, 'utf8')
  if (options.shell === true) {
    await fs.writeFile(path.join(directory, 'src', 'layout.ts'), createLayoutSource(options.pluginId), 'utf8')
  }

  return loadPluginPackage(directory, projectRoot)
}

export function resolvePluginDirectory(directory: string, projectRoot = process.cwd()): string {
  // 同时接受插件名和路径：按「长得像路径」判断而不是探测存在性，因为 create 场景下目标目录还不存在。
  const candidate = directory.trim() === '' ? '.' : directory
  const looksLikePath = candidate === '.' || candidate === '..' || candidate.includes('/') || candidate.includes('\\')
  return path.resolve(projectRoot, looksLikePath ? candidate : path.join('plugins', candidate))
}

export async function resolvePluginProjectRoot(
  packageDirectory: string,
  fallbackRoot = process.cwd()
): Promise<string> {
  // 依赖分类和校验都以 workspace 根为基准；插件目录可以嵌套任意深，只能向上查找 pnpm-workspace.yaml。
  let currentDirectory = path.resolve(packageDirectory)
  while (true) {
    if (await fileExists(path.join(currentDirectory, 'pnpm-workspace.yaml'))) return currentDirectory
    const parentDirectory = path.dirname(currentDirectory)
    if (parentDirectory === currentDirectory) return path.resolve(fallbackRoot)
    currentDirectory = parentDirectory
  }
}

export function getPluginName(pluginId: string): string {
  const separatorIndex = pluginId.indexOf('/')
  return separatorIndex < 0 ? pluginId : pluginId.slice(separatorIndex + 1)
}

function assertPluginModule(plugin: unknown, entryFile: string): asserts plugin is Plugin {
  if (!plugin || typeof plugin !== 'object') {
    throw new Error(`Plugin entry must default-export an object: ${entryFile}`)
  }
}

async function readPackageJson(packageJsonPath: string): Promise<LiteWikiPackageJson> {
  const text = await fs.readFile(packageJsonPath, 'utf8')
  const value = JSON.parse(text) as LiteWikiPackageJson
  if (!value || typeof value !== 'object') throw new Error(`package.json must be a JSON object: ${packageJsonPath}`)
  return value
}

async function readDirectoryEntries(directory: string): Promise<string[]> {
  try {
    return await fs.readdir(directory)
  } catch (error) {
    if (isMissingFileError(error)) return []
    throw error
  }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

async function firstExistingFile(filePaths: readonly string[]): Promise<string | null> {
  for (const filePath of filePaths) {
    if (await fileExists(filePath)) return filePath
  }
  return null
}

function validateDependencies(
  pluginId: string,
  dependencies: PluginDependencyList | undefined,
  packageDependencies: Readonly<Record<string, string>> | undefined,
  projectRoot: string,
  errors: string[]
) {
  for (const dependency of dependencies ?? []) {
    if (!isPluginId(dependency)) errors.push(`Plugin ${pluginId} declares an invalid dependency ID: ${dependency}`)
    if (!packageDependencies?.[dependency]) {
      errors.push(
        `Dependency ${dependency} required by plugin ${pluginId} is not declared in package.json dependencies.`
      )
      continue
    }
    if (classifyPackage(dependency, projectRoot) !== 'plugin') {
      errors.push(`Dependency ${dependency} required by plugin ${pluginId} is not a LiteWiki Plugin package.`)
    }
  }
}

function validateAssets(pluginId: string, assets: Plugin['assets'], errors: string[]): void {
  const prefix = `$:/plugins/${pluginId}/`
  for (const asset of assets ?? []) {
    if (!asset.path.startsWith(prefix)) {
      errors.push(`Asset of plugin ${pluginId} is outside its own resource path: ${asset.path}`)
    }
  }
}

function createIndexSource(pluginId: string, shell: boolean): string {
  return `import type { Plugin } from '@lite-wiki/core'\n\nconst plugin = {\n  id: ${JSON.stringify(pluginId)},\n  shell: ${shell},\n  version: '0.1.0',\n  register() {},\n} satisfies Plugin\n\nexport default plugin\n`
}

function createLayoutSource(pluginId: string): string {
  return `import type { ApplicationShellContext } from '@lite-wiki/core'\n\nexport default function mountShell({ signal }: ApplicationShellContext): void {\n  const container = document.createElement('div')\n  document.body.append(container)\n  signal.addEventListener('abort', () => container.remove(), { once: true })\n  const main = document.createElement('main')\n  main.textContent = ${JSON.stringify(`${pluginId} Shell`)}\n  container.replaceChildren(main)\n}\n`
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function dedupe(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function isMissingFileError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
}

function normalizePath(value: string): string {
  return value.split(path.sep).join('/')
}
