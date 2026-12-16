import { assertPluginId, assertPluginManifest, type PluginManifest } from '@lite-wiki/core'
import ts from '@typescript/typescript6'
import { existsSync, readFileSync, statSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { classifyPackage, findDependencyPackageJson } from './build/dependencies.ts'
import { normalizePath } from './build/paths.ts'

export type LiteWikiPackageJson = {
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  exports?: Record<string, unknown>
  liteWiki?: {
    kind?: unknown
    worker?: { entry: string; modules?: string[] }
  }
  name?: unknown
  type?: unknown
  version?: unknown
}

export type LoadedPluginPackage = {
  directory: string
  entryFile?: string
  packageJson: LiteWikiPackageJson
  packageJsonPath: string
  manifest: PluginManifest
  sourceDirectory: string
  sourceRoot: string
  buildEntry?: string
  htmlEntry?: string
  contentModulesEntry?: string
  workerSources?: { entry: string; modules: readonly string[] }
  gateEntry?: string
  browserEntries: readonly string[]
}

export type PluginCheckResult = {
  errors: string[]
  package: LoadedPluginPackage | null
}

/** 只读取包声明和源码文本，绝不求值浏览器入口。 */
export function loadPluginPackageSync(directory: string, projectRoot = process.cwd()): LoadedPluginPackage {
  const packageDirectory = resolvePluginDirectory(directory, projectRoot)
  const packageJsonPath = path.join(packageDirectory, 'package.json')
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as LiteWikiPackageJson
  if (packageJson.type !== 'module') throw new Error('package.json must declare "type": "module".')
  if (packageJson.liteWiki?.kind !== 'plugin') throw new Error('package.json must declare liteWiki.kind: "plugin".')
  assertPluginId(packageJson.name)
  if (packageJson.name === '@lite-wiki/core') throw new Error('@lite-wiki/core cannot be a Plugin package.')
  if (typeof packageJson.version !== 'string' || !packageJson.version.trim())
    throw new Error('Package version is missing.')
  const sourceRoot = path.join(packageDirectory, 'src')
  const resolveSource = (value: unknown): string => {
    if (typeof value !== 'string' || !value.startsWith('./src/') || value.split(/[\\/]/).includes('..'))
      throw new Error(`Plugin source must be inside ./src/: ${value}`)
    const file = path.resolve(packageDirectory, value)
    const relative = path.relative(sourceRoot, file)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
      throw new Error('Invalid plugin source: ' + value)
    if (!existsSync(file)) throw new Error('Plugin source is missing: ' + value)
    return file
  }
  const toResource = (file: string) =>
    '$:/plugins/' + packageJson.name + '/' + normalizePath(path.relative(sourceRoot, file))
  const entryFile = findSourceFile(sourceRoot, ['index.ts', 'index.tsx'])
  const buildEntry = findConventionalEntry(sourceRoot, 'build')
  const htmlEntry = findConventionalEntry(sourceRoot, 'html')
  const uiEntry = findConventionalEntry(sourceRoot, 'ui')
  const contentModulesEntry = findConventionalEntry(sourceRoot, 'content-modules')
  const gateEntry = findConventionalEntry(sourceRoot, 'gate')
  const worker = packageJson.liteWiki.worker
  let workerSources: LoadedPluginPackage['workerSources']
  if (worker !== undefined) {
    if (!worker || typeof worker !== 'object' || (worker.modules !== undefined && !Array.isArray(worker.modules))) {
      throw new Error(`Invalid liteWiki.worker: ${packageJson.name}`)
    }
    const resolveWorkerSource = (source: string) => {
      const file = resolveSource(source)
      if (!/\.[jt]s$/.test(file) || /\.(?:test|d)\.[jt]s$/.test(file) || !statSync(file).isFile()) {
        throw new Error(`Worker entry must be a JS or TS source file: ${source}`)
      }
      return file
    }
    workerSources = {
      entry: resolveWorkerSource(worker.entry),
      modules: (worker.modules ?? []).map(resolveWorkerSource)
    }
  }
  const workerId = (source: string) => toResource(source).replace(/\.[jt]s$/, '.js')
  const optionalPluginDependencies = readOptionalPluginDependencies(packageJson, packageDirectory)
  const manifest: PluginManifest = {
    id: packageJson.name,
    version: packageJson.version,
    ...(entryFile ? { entry: toResource(entryFile) } : {}),
    pluginDependencies: Object.keys(packageJson.dependencies ?? {})
      .filter((id) => classifyPackage(id, packageDirectory) === 'plugin')
      .sort(),
    ...(optionalPluginDependencies.length ? { optionalPluginDependencies } : {}),
    ...(htmlEntry ? { html: toResource(htmlEntry) } : {}),
    ...(gateEntry ? { gate: toResource(gateEntry) } : {}),
    ...(uiEntry ? { ui: toResource(uiEntry) } : {}),
    ...(workerSources
      ? { worker: { entry: workerId(workerSources.entry), modules: workerSources.modules.map(workerId) } }
      : {}),
    ...(contentModulesEntry ? { contentModules: toResource(contentModulesEntry) } : {})
  }
  assertPluginManifest(manifest)
  const browserEntries = new Set<string>(entryFile ? [entryFile] : [])
  for (const [specifier, value] of Object.entries(packageJson.exports ?? {})) {
    if (specifier.includes('*')) throw new Error('Plugin exports must be explicit: ' + specifier)
    if (typeof value !== 'string') throw new Error('Plugin export must point to a source file: ' + specifier)
    const file = resolveSource(value)
    if (file !== buildEntry) browserEntries.add(file)
  }
  if (gateEntry) browserEntries.add(gateEntry)
  if (htmlEntry) browserEntries.add(htmlEntry)
  if (uiEntry) browserEntries.add(uiEntry)
  if (workerSources) {
    const occupied = new Set(
      [...browserEntries, buildEntry, contentModulesEntry]
        .filter((file): file is string => !!file)
        .map((file) => toResource(file).replace(/\.[jt]sx?$/, '.js'))
    )
    for (const source of [workerSources.entry, ...workerSources.modules]) {
      if (occupied.has(workerId(source))) throw new Error(`Worker source must be private to its target: ${source}`)
    }
  }
  return {
    directory: packageDirectory,
    ...(entryFile ? { entryFile } : {}),
    packageJson,
    packageJsonPath,
    manifest,
    sourceRoot,
    sourceDirectory: normalizePath(path.relative(projectRoot, sourceRoot)),
    browserEntries: [...browserEntries],
    ...(buildEntry ? { buildEntry } : {}),
    ...(htmlEntry ? { htmlEntry } : {}),
    ...(contentModulesEntry ? { contentModulesEntry } : {}),
    ...(workerSources ? { workerSources } : {}),
    ...(gateEntry ? { gateEntry } : {})
  }
}

/** 插件包用 optionalDependencies 声明可后装的插件。缺包时保留声明，不解析其源码或按 scope 猜身份。 */
function readOptionalPluginDependencies(pkg: LiteWikiPackageJson, directory: string): string[] {
  if (pkg.optionalDependencies === undefined) return []
  if (
    !pkg.optionalDependencies ||
    typeof pkg.optionalDependencies !== 'object' ||
    Array.isArray(pkg.optionalDependencies)
  )
    throw new Error(`Invalid optionalDependencies: ${pkg.name}`)
  for (const [id, range] of Object.entries(pkg.optionalDependencies)) {
    assertPluginId(id)
    if (typeof range !== 'string' || !range.trim()) throw new Error(`Invalid optional dependency: ${pkg.name} -> ${id}`)
    if (Object.hasOwn(pkg.dependencies ?? {}, id))
      throw new Error(`Dependency cannot also be optional: ${pkg.name} -> ${id}`)
    const metadata = findDependencyPackageJson(id, directory)
    if (metadata) {
      const target = JSON.parse(readFileSync(metadata, 'utf8')) as LiteWikiPackageJson
      if (target.name !== id || target.liteWiki?.kind !== 'plugin')
        throw new Error(`Expected a LiteWiki plugin in optionalDependencies: ${pkg.name} -> ${id}`)
    }
  }
  return Object.keys(pkg.optionalDependencies).sort()
}

function findConventionalEntry(
  sourceRoot: string,
  name: 'build' | 'gate' | 'html' | 'ui' | 'content-modules'
): string | undefined {
  return findSourceFile(sourceRoot, [name + '.ts', name + '/index.ts', name + '/index.tsx'])
}

function findSourceFile(sourceRoot: string, candidates: readonly string[]): string | undefined {
  return candidates
    .map((candidate) => path.join(sourceRoot, candidate))
    .find((file) => statSync(file, { throwIfNoEntry: false })?.isFile())
}

export async function loadPluginPackage(directory: string, projectRoot = process.cwd()): Promise<LoadedPluginPackage> {
  const packageDirectory = resolvePluginDirectory(directory, projectRoot)
  const root = await resolvePluginProjectRoot(packageDirectory, projectRoot)
  return loadPluginPackageSync(packageDirectory, root)
}

export function projectPluginManifest(manifest: PluginManifest, sourceMode = false): PluginManifest {
  const compiled = (file: string) => file.replace(/\.(?:tsx?|jsx?)$/, '.js')
  return {
    ...structuredClone(manifest),
    ...(manifest.entry ? { entry: sourceMode ? manifest.entry : compiled(manifest.entry) } : {}),
    ...(manifest.contentModules ? { contentModules: compiled(manifest.contentModules) } : {}),
    ...(manifest.gate ? { gate: sourceMode ? manifest.gate : compiled(manifest.gate) } : {}),
    ...(manifest.html ? { html: sourceMode ? manifest.html : compiled(manifest.html) } : {}),
    ...(manifest.ui ? { ui: sourceMode ? manifest.ui : compiled(manifest.ui) } : {})
  }
}

export async function inspectPluginPackage(directory: string, projectRoot = process.cwd()): Promise<PluginCheckResult> {
  const errors: string[] = []
  let loaded: LoadedPluginPackage | null = null
  try {
    loaded = await loadPluginPackage(directory, projectRoot)
    if (!loaded.packageJson.devDependencies?.['@lite-wiki/plugin-cli'])
      errors.push('Plugins must declare @lite-wiki/plugin-cli in devDependencies.')
    if (!loaded.packageJson.dependencies?.['@lite-wiki/core'])
      errors.push('Plugins must declare @lite-wiki/core in dependencies.')
    if (loaded.entryFile) await inspectActivationEntry(loaded.entryFile, errors)
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error))
  }
  return { errors: [...new Set(errors)], package: loaded }
}

async function inspectActivationEntry(file: string, errors: string[]): Promise<void> {
  const source = await fs.readFile(file, 'utf8')
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const declaration = ast.statements.find(ts.isExportAssignment)
  if (!declaration || declaration.isExportEquals) {
    errors.push('Plugin entry must provide a default export.')
    return
  }
  if (!ts.isCallExpression(declaration.expression)) return
  const descriptor = declaration.expression.arguments[0]
  if (!descriptor || !ts.isObjectLiteralExpression(descriptor)) return
  for (const property of descriptor.properties) {
    const name = property.name?.getText(ast)
    if (
      name &&
      [
        'id',
        'version',
        'register',
        'deactivate',
        'requires',
        'ui',
        'assets',
        'workers',
        'html',
        'contentModules',
        'consumes',
        'provides',
        'extensionPoints'
      ].includes(name.replace(/^['"]|['"]$/g, ''))
    ) {
      errors.push('Runtime entry contains package or legacy field: ' + name)
    }
  }
}

export async function createPluginPackage(options: {
  directory?: string
  pluginId: string
  projectRoot?: string
  ui?: boolean
}): Promise<LoadedPluginPackage> {
  const projectRoot = options.projectRoot ?? process.cwd()
  assertPluginId(options.pluginId)
  const directory = path.resolve(
    projectRoot,
    options.directory ?? path.join('plugins', getPluginName(options.pluginId))
  )
  const existing = await fs.readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  if (existing.length) throw new Error('Target plugin directory is not empty, refusing to overwrite: ' + directory)
  const packageJson = {
    name: options.pluginId,
    version: '0.1.0',
    type: 'module',
    liteWiki: { kind: 'plugin' },
    scripts: { check: 'lw-plugin check .', build: 'lw-plugin build .' },
    dependencies: { '@lite-wiki/core': 'workspace:*' },
    devDependencies: { '@lite-wiki/plugin-cli': '^0.1.0' }
  }
  await fs.mkdir(path.join(directory, 'src'), { recursive: true })
  await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify(packageJson, null, 2) + '\n', 'utf8')
  if (options.ui) {
    const ui = `import { defineApplicationUI } from '@lite-wiki/core'

export default defineApplicationUI({
  mount({ application: { document }, signal }) {
    const element = document.createElement('main')
    element.textContent = 'LiteWiki UI'
    document.body.append(element)
    signal.addEventListener('abort', () => element.remove(), { once: true })
  }
})
`
    await fs.writeFile(path.join(directory, 'src', 'ui.ts'), ui, 'utf8')
  }
  return loadPluginPackage(directory, projectRoot)
}

export function resolvePluginDirectory(directory: string, projectRoot = process.cwd()): string {
  const candidate = directory.trim() ? directory : '.'
  const isPath = candidate === '.' || candidate === '..' || candidate.includes('/') || candidate.includes('\\')
  return path.resolve(projectRoot, isPath ? candidate : path.join('plugins', candidate))
}

export async function resolvePluginProjectRoot(
  packageDirectory: string,
  fallbackRoot = process.cwd()
): Promise<string> {
  let current = path.resolve(packageDirectory)
  while (true) {
    if (existsSync(path.join(current, 'pnpm-workspace.yaml'))) return current
    const parent = path.dirname(current)
    if (parent === current) return path.resolve(fallbackRoot)
    current = parent
  }
}

export function getPluginName(id: string): string {
  const separator = id.indexOf('/')
  return separator < 0 ? id : id.slice(separator + 1)
}
