import { type ApplicationPluginModule, type PluginDependencyList } from '@lite-wiki/core'
import { assertPluginId, isPluginId } from '@lite-wiki/core/build'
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
  plugin: ApplicationPluginModule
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
  const module = await import(`${pathToFileURL(entryFile).href}?liteWikiPlugin=${Date.now()}`)
  const plugin = module.default as ApplicationPluginModule
  assertPluginModule(plugin, entryFile)

  const relativeSourceDirectory = normalizePath(path.relative(resolvedProjectRoot, sourceRoot))
  return {
    directory: packageDirectory,
    entryFile,
    packageJson,
    packageJsonPath,
    plugin,
    sourceDirectory: relativeSourceDirectory,
    sourceRoot,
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

  if (packageJson.type !== 'module') errors.push('package.json 必须声明 "type": "module"。')
  if (packageJson.liteWiki?.kind !== 'plugin') {
    errors.push('package.json 必须声明 "liteWiki": { "kind": "plugin" }。')
  }
  if (!packageJson.devDependencies?.['@lite-wiki/plugin-cli']) {
    errors.push('插件必须在 devDependencies 中声明 @lite-wiki/plugin-cli。')
  }
  if (packageJson.scripts?.check !== 'lite-wiki-plugin check .') {
    warnings.push('建议将 scripts.check 设置为 "lite-wiki-plugin check ."。')
  }
  if (packageJson.scripts?.build !== 'lite-wiki-plugin build .') {
    warnings.push('建议将 scripts.build 设置为 "lite-wiki-plugin build ."。')
  }
  if (packageJson.exports?.['.'] !== './src/index.ts') {
    errors.push('package.json 的 exports["."] 必须指向 "./src/index.ts"。')
  }
  if (typeof packageJson.name !== 'string' || !isPluginId(packageJson.name)) {
    errors.push('package.json 的 name 必须使用合法的 npm 包名插件 ID（name 或 @scope/name）。')
  }
  if (!packageJson.dependencies?.['@lite-wiki/core']) {
    errors.push('插件必须在 dependencies 中声明 @lite-wiki/core。')
  }

  if (!loadedPackage) return { errors: dedupe(errors), package: loadedPackage, warnings }

  const { plugin } = loadedPackage
  if (packageJson.name !== plugin.id) {
    errors.push(`package.json 的 name 与插件 id 不一致：${String(packageJson.name)} !== ${plugin.id}`)
  }
  if (!isPluginId(plugin.id)) {
    errors.push(`插件 ID 非法：${plugin.id}`)
  }
  if (typeof plugin.version !== 'string' || plugin.version.trim() === '') {
    errors.push(`插件 ${plugin.id} 必须声明非空 version。`)
  }
  if (typeof plugin.register !== 'function') {
    errors.push(`插件 ${plugin.id} 必须提供 register 函数。`)
  }
  validateDependencies(plugin.id, plugin.requires, packageJson.dependencies, resolvedProjectRoot, errors)
  validateAssets(plugin.id, plugin.assets, errors)

  const expectedSourceDirectory = path.join(packageDirectory, 'src')
  if (path.resolve(loadedPackage.sourceRoot) !== path.resolve(expectedSourceDirectory)) {
    errors.push('插件源码必须位于当前插件包的 src 目录，入口必须是 src/index.ts。')
  }

  const layoutFiles = ['layout.ts', 'layout.tsx'].map((fileName) => path.join(loadedPackage.sourceRoot, fileName))
  const layoutFile = await firstExistingFile(layoutFiles)
  if (plugin.shell === true && !layoutFile) {
    errors.push(`Shell 插件缺少 ${path.relative(loadedPackage.directory, layoutFiles[0])} 或 layout.tsx。`)
  }
  if (plugin.shell !== true && layoutFile) {
    warnings.push('非 Shell 插件包含 layout.ts 或 layout.tsx；构建时不会把它作为 Application Shell 使用。')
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
    throw new Error(`目标插件目录不为空，拒绝覆盖：${directory}`)
  }

  const packageJson = {
    name: options.pluginId,
    version: '0.1.0',
    type: 'module',
    liteWiki: {
      kind: 'plugin',
    },
    exports: {
      '.': './src/index.ts',
    },
    scripts: {
      check: 'lite-wiki-plugin check .',
      build: 'lite-wiki-plugin build .',
    },
    dependencies: {
      '@lite-wiki/core': 'workspace:*',
    },
    devDependencies: {
      '@lite-wiki/plugin-cli': '^0.1.0',
    },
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
  const candidate = directory.trim() === '' ? '.' : directory
  const looksLikePath = candidate === '.' || candidate === '..' || candidate.includes('/') || candidate.includes('\\')
  return path.resolve(projectRoot, looksLikePath ? candidate : path.join('plugins', candidate))
}

export async function resolvePluginProjectRoot(
  packageDirectory: string,
  fallbackRoot = process.cwd(),
): Promise<string> {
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

function assertPluginModule(plugin: unknown, entryFile: string): asserts plugin is ApplicationPluginModule {
  if (!plugin || typeof plugin !== 'object') {
    throw new Error(`插件入口必须默认导出对象：${entryFile}`)
  }
}

async function readPackageJson(packageJsonPath: string): Promise<LiteWikiPackageJson> {
  const text = await fs.readFile(packageJsonPath, 'utf8')
  const value = JSON.parse(text) as LiteWikiPackageJson
  if (!value || typeof value !== 'object') throw new Error(`package.json 必须是 JSON 对象：${packageJsonPath}`)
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
  errors: string[],
) {
  for (const dependency of dependencies ?? []) {
    if (!isPluginId(dependency)) errors.push(`插件 ${pluginId} 声明了非法依赖 ID：${dependency}`)
    if (!packageDependencies?.[dependency]) {
      errors.push(`插件 ${pluginId} 的 requires 依赖未在 package.json dependencies 中声明：${dependency}`)
      continue
    }
    if (classifyPackage(dependency, projectRoot) !== 'plugin') {
      errors.push(`插件 ${pluginId} 的 requires 依赖不是 LiteWiki Plugin 包：${dependency}`)
    }
  }
}

function validateAssets(pluginId: string, assets: ApplicationPluginModule['assets'], errors: string[]): void {
  const prefix = `lw://system/plugins/${pluginId}/`
  for (const asset of assets ?? []) {
    if (!asset.path.startsWith(prefix)) {
      errors.push(`插件 ${pluginId} 的资源不属于自身资源路径：${asset.path}`)
    }
  }
}

function createIndexSource(pluginId: string, shell: boolean): string {
  return `import type { ApplicationPluginModule } from '@lite-wiki/core'\n\nconst plugin = {\n  id: ${JSON.stringify(pluginId)},\n  shell: ${shell},\n  version: '0.1.0',\n  register() {},\n} satisfies ApplicationPluginModule\n\nexport default plugin\n`
}

function createLayoutSource(pluginId: string): string {
  return `import type { ApplicationShellContext } from '@lite-wiki/core'\n\nexport default function mountShell({ container }: ApplicationShellContext): void {\n  if (!(container instanceof HTMLElement)) {\n    throw new Error('LiteWiki Shell 需要挂载到 HTMLElement。')\n  }\n\n  const main = document.createElement('main')\n  main.textContent = ${JSON.stringify(`${pluginId} Shell`)}\n  container.replaceChildren(main)\n}\n`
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
