import { assertPluginId, assertPluginManifest, type PluginManifest, type PluginWorker } from '@lite-wiki/core'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import ts from 'typescript'

export type LiteWikiPackageJson = {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  exports?: Record<string, unknown>
  liteWiki?: {
    kind?: unknown
    html?: unknown
    build?: unknown
    workers?: unknown
    importResolvers?: unknown
    contentTypes?: unknown
  }
  name?: unknown
  scripts?: Record<string, unknown>
  type?: unknown
  version?: unknown
}

export type PluginContentTypeSource = {
  contentType: string
  file: string
}

export type LoadedPluginPackage = {
  directory: string
  entryFile: string
  packageJson: LiteWikiPackageJson
  packageJsonPath: string
  manifest: PluginManifest
  sourceDirectory: string
  sourceRoot: string
  buildEntry?: string
  htmlEntry?: string
  workerSources: readonly PluginWorker[]
  contentTypeSources: readonly PluginContentTypeSource[]
  browserEntries: readonly string[]
}

export type PluginCheckResult = {
  errors: string[]
  package: LoadedPluginPackage | null
  warnings: string[]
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
  if (packageJson.exports?.['.'] !== './src/index.ts')
    throw new Error('package.json exports["."] must point to "./src/index.ts".')
  const sourceRoot = path.join(packageDirectory, 'src')
  const resolveSource = (value: unknown): string => {
    if (typeof value !== 'string' || !value.startsWith('./src/') || value.split(/[\\/]/).includes('..')) {
      throw new Error('Plugin source must be inside ./src/: ' + String(value))
    }
    const file = path.resolve(packageDirectory, value)
    const relative = path.relative(sourceRoot, file)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
      throw new Error('Invalid plugin source: ' + value)
    if (!existsSync(file)) throw new Error('Plugin source is missing: ' + value)
    return file
  }
  const toResource = (file: string) =>
    '$:/plugins/' + packageJson.name + '/' + normalizePath(path.relative(sourceRoot, file))
  const entryFile = resolveSource('./src/index.ts')
  const metadata = packageJson.liteWiki
  const buildEntry = metadata.build === undefined ? undefined : resolveSource(metadata.build)
  const htmlEntry = metadata.html === undefined ? undefined : resolveSource(metadata.html)
  if (metadata.workers !== undefined && !Array.isArray(metadata.workers))
    throw new Error('liteWiki.workers must be an array.')
  if (metadata.importResolvers !== undefined && !Array.isArray(metadata.importResolvers))
    throw new Error('liteWiki.importResolvers must be an array.')
  if (metadata.contentTypes !== undefined && !Array.isArray(metadata.contentTypes))
    throw new Error('liteWiki.contentTypes must be an array.')
  const importResolvers = metadata.importResolvers as readonly string[] | undefined
  const workerSources = ((metadata.workers ?? []) as PluginWorker[]).map((worker) => ({
    name: worker.name,
    entry: normalizePath(path.relative(sourceRoot, resolveSource(worker.entry))),
    ...(worker.bootstrap
      ? { bootstrap: worker.bootstrap.map((file) => normalizePath(path.relative(sourceRoot, resolveSource(file)))) }
      : {}),
    ...(worker.modules
      ? { modules: worker.modules.map((file) => normalizePath(path.relative(sourceRoot, resolveSource(file)))) }
      : {})
  }))
  const contentTypeSources = ((metadata.contentTypes ?? []) as { contentType?: unknown; module?: unknown }[]).map(
    (entry): PluginContentTypeSource => {
      if (typeof entry?.contentType !== 'string' || !entry.contentType.trim() || typeof entry.module !== 'string') {
        throw new Error('liteWiki.contentTypes entries must be { contentType, module } objects.')
      }
      return {
        contentType: entry.contentType,
        file: normalizePath(path.relative(sourceRoot, resolveSource(entry.module)))
      }
    }
  )
  const manifest: PluginManifest = {
    id: packageJson.name,
    version: packageJson.version,
    entry: toResource(entryFile),
    workers: workerSources.map((worker) => ({
      name: worker.name,
      entry: '$:/plugins/' + packageJson.name + '/' + worker.entry,
      ...(worker.bootstrap
        ? { bootstrap: worker.bootstrap.map((file) => '$:/plugins/' + packageJson.name + '/' + file) }
        : {}),
      ...(worker.modules
        ? { modules: worker.modules.map((file) => '$:/plugins/' + packageJson.name + '/' + file) }
        : {})
    })),
    ...(htmlEntry ? { html: toResource(htmlEntry) } : {}),
    ...(importResolvers !== undefined ? { importResolvers } : {}),
    ...(contentTypeSources.length > 0
      ? {
        contentTypes: contentTypeSources.map((entry) => ({
          contentType: entry.contentType,
          module: '$:/plugins/' + packageJson.name + '/' + entry.file
        }))
      }
      : {})
  }
  assertPluginManifest(manifest)
  const browserEntries = new Set<string>([entryFile])
  for (const [specifier, value] of Object.entries(packageJson.exports ?? {})) {
    if (specifier.includes('*')) throw new Error('Plugin exports must be explicit: ' + specifier)
    if (typeof value !== 'string') throw new Error('Plugin export must point to a source file: ' + specifier)
    const file = resolveSource(value)
    if (file !== buildEntry) browserEntries.add(file)
  }
  if (htmlEntry) browserEntries.add(htmlEntry)
  return {
    directory: packageDirectory,
    entryFile,
    packageJson,
    packageJsonPath,
    manifest,
    sourceRoot,
    sourceDirectory: normalizePath(path.relative(projectRoot, sourceRoot)),
    workerSources,
    contentTypeSources,
    browserEntries: [...browserEntries],
    ...(buildEntry ? { buildEntry } : {}),
    ...(htmlEntry ? { htmlEntry } : {})
  }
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
    entry: sourceMode ? manifest.entry : compiled(manifest.entry),
    workers: manifest.workers.map((worker) => ({
      ...worker,
      entry: compiled(worker.entry),
      ...(worker.bootstrap ? { bootstrap: worker.bootstrap.map(compiled) } : {}),
      ...(worker.modules ? { modules: worker.modules.map(compiled) } : {})
    })),
    ...(manifest.contentTypes
      ? { contentTypes: manifest.contentTypes.map((entry) => ({ ...entry, module: compiled(entry.module) })) }
      : {}),
    ...(manifest.html ? { html: sourceMode ? manifest.html : compiled(manifest.html) } : {})
  }
}

export async function inspectPluginPackage(directory: string, projectRoot = process.cwd()): Promise<PluginCheckResult> {
  const errors: string[] = []
  const warnings: string[] = []
  let loaded: LoadedPluginPackage | null = null
  try {
    loaded = await loadPluginPackage(directory, projectRoot)
    if (!loaded.packageJson.devDependencies?.['@lite-wiki/plugin-cli'])
      errors.push('Plugins must declare @lite-wiki/plugin-cli in devDependencies.')
    if (!loaded.packageJson.dependencies?.['@lite-wiki/core'])
      errors.push('Plugins must declare @lite-wiki/core in dependencies.')
    if (loaded.packageJson.scripts?.check !== 'lite-wiki-plugin check .')
      warnings.push('Set scripts.check to "lite-wiki-plugin check .".')
    if (loaded.packageJson.scripts?.build !== 'lite-wiki-plugin build .')
      warnings.push('Set scripts.build to "lite-wiki-plugin build .".')
    const source = await fs.readFile(loaded.entryFile, 'utf8')
    const ast = ts.createSourceFile(loaded.entryFile, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const declaration = ast.statements.find(ts.isExportAssignment)
    if (!declaration || declaration.isExportEquals) errors.push('Plugin entry must provide a default export.')
    if (declaration && ts.isCallExpression(declaration.expression) && declaration.expression.arguments[0]) {
      const descriptor = declaration.expression.arguments[0]
      if (ts.isObjectLiteralExpression(descriptor)) {
        for (const property of descriptor.properties) {
          if (
            property.name &&
            [
              'id',
              'version',
              'register',
              'deactivate',
              'requires',
              'shell',
              'assets',
              'workers',
              'html',
              'importResolvers',
              'contentTypes',
              'consumes',
              'provides',
              'extensionPoints'
            ].includes(property.name.getText(ast).replace(/^['"]|['"]$/g, ''))
          ) {
            errors.push('Runtime entry contains package or legacy field: ' + property.name.getText(ast))
          }
        }
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error))
  }
  return { errors: [...new Set(errors)], package: loaded, warnings }
}

export async function createPluginPackage(options: {
  directory?: string
  pluginId: string
  projectRoot?: string
  shell?: boolean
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
    exports: { '.': './src/index.ts' },
    scripts: { check: 'lite-wiki-plugin check .', build: 'lite-wiki-plugin build .' },
    dependencies: { '@lite-wiki/core': 'workspace:*' },
    devDependencies: { '@lite-wiki/plugin-cli': '^0.1.0' }
  }
  const index = options.shell
    ? "import { definePlugin } from '@lite-wiki/core'\n\nexport default definePlugin({\n  activate() {\n    return { shell: { async mount(context) {\n      const { default: mount } = await import('./layout.ts')\n      mount(context)\n    } } }\n  }\n})\n"
    : "import { definePlugin } from '@lite-wiki/core'\n\nexport default definePlugin({})\n"
  await fs.mkdir(path.join(directory, 'src'), { recursive: true })
  await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify(packageJson, null, 2) + '\n', 'utf8')
  await fs.writeFile(path.join(directory, 'src', 'index.ts'), index, 'utf8')
  if (options.shell) {
    await fs.writeFile(
      path.join(directory, 'src', 'layout.ts'),
      "import type { ApplicationShellContext } from '@lite-wiki/core'\n\nexport default function mountShell({ signal }: ApplicationShellContext): void {\n  const element = document.createElement('main')\n  element.textContent = 'LiteWiki Shell'\n  document.body.append(element)\n  signal.addEventListener('abort', () => element.remove(), { once: true })\n}\n",
      'utf8'
    )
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

function normalizePath(file: string): string {
  return file.split(path.sep).join('/')
}
