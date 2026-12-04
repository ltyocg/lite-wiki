// 插件 CLI 与应用构建共用的依赖分析器。
import { isPluginId, type PluginDependencyRequirements } from '@lite-wiki/core'
import ts from '@typescript/typescript6'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { type ResolveResult, ResolverFactory } from 'rolldown/experimental'
import type { ModuleEntry } from './collect.ts'
import { normalizePath, toDependencyPath } from './paths.ts'

export const virtualDependencyPrefix = 'virtual:dependency:'

type LiteWikiImportAliases = Record<string, string>

export type DependencyBuildPlan = {
  entries: ModuleEntry[]
  imports: LiteWikiImportAliases
  resolutions: ReadonlyMap<string, Pick<ResolvedDependency, 'commonJs' | 'resolvedPath'>>
  requirementsByPlugin: Readonly<Record<string, PluginDependencyRequirements>>
  specifiers: string[]
  versions: Readonly<Record<string, string>>
}

export type DependencyDeclarations = {
  pluginIdsBySourceDirectory: Readonly<Record<string, string>>
  plugins: Readonly<Record<string, Readonly<Record<string, string>>>>
  pluginDependencies: Readonly<Record<string, readonly string[]>>
  system: Readonly<Record<string, string>>
}

export type DependencyPluginDefinition = {
  dependencies?: Readonly<Record<string, string>>
  id: string
  pluginDependencies: readonly string[]
  sourceDirectory: string
}

export type LiteWikiPackageKind = 'core' | 'external' | 'plugin' | 'runtime'

export function getThirdPartyDependencies(
  dependencies: Readonly<Record<string, string>> | undefined,
  rootDir: string
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(dependencies ?? {}).filter(([packageName]) => classifyPackage(packageName, rootDir) === 'external')
  )
}

// 分类需要读盘解析 package.json，构建过程中同一包会被反复查询，以 rootDir+包名 为键缓存。
const packageKindCache = new Map<string, LiteWikiPackageKind>()

export function classifyPackage(packageName: string, rootDir: string): LiteWikiPackageKind {
  if (packageName === '@lite-wiki/core') return 'core'
  if (packageName === '@lite-wiki/runtime') return 'runtime'

  const cacheKey = `${rootDir}\0${packageName}`
  const cachedKind = packageKindCache.get(cacheKey)
  if (cachedKind) return cachedKind

  const packageJsonPath = findDependencyPackageJson(packageName, rootDir)
  const kind = packageJsonPath ? readPackageKind(packageJsonPath) : 'external'
  packageKindCache.set(cacheKey, kind)
  return kind
}

/** 查找已安装的包声明，不要求包公开根导出或 package.json。 */
export function findDependencyPackageJson(packageName: string, fromDirectory: string): string | undefined {
  if (!isPluginId(packageName)) return
  const resolver = createRequire(path.join(fromDirectory, 'package.json'))
  const metadata = `${packageName}/package.json`
  for (const directory of resolver.resolve.paths(metadata) ?? []) {
    const candidate = path.join(directory, metadata)
    if (existsSync(candidate)) return realpathSync(candidate)
  }
}

export type DependencyBuildOptions = {
  compilerRuntimeByPlugin?: Readonly<Record<string, string>>
  dependencyDeclarations?: DependencyDeclarations
  jsxImportSourceByPlugin?: Readonly<Record<string, string>>
}

export function createDependencyDeclarations(
  pluginDefinitions: readonly DependencyPluginDefinition[],
  systemDependencies: Readonly<Record<string, string>>
): DependencyDeclarations {
  return {
    pluginIdsBySourceDirectory: Object.fromEntries(
      pluginDefinitions.map((plugin) => [normalizePath(plugin.sourceDirectory), plugin.id])
    ),
    plugins: Object.fromEntries(pluginDefinitions.map((plugin) => [plugin.id, plugin.dependencies ?? {}])),
    pluginDependencies: Object.fromEntries(pluginDefinitions.map((plugin) => [plugin.id, plugin.pluginDependencies])),
    system: systemDependencies
  }
}

type VirtualDependencyRequest = {
  resolvedPath: string
  specifier: string
}

export async function collectDependencyBuildPlan(
  moduleEntries: ModuleEntry[],
  rootDir: string,
  options?: DependencyBuildOptions
): Promise<DependencyBuildPlan> {
  const resolve = createDependencyResolver()
  const resolved = new Map<string, ResolvedDependency>()
  const requirements = new Map<string, Set<string>>()
  const versions: Record<string, string> = Object.create(null)

  const add = (specifier: string, importer: string, ownerId: string | null) => {
    const dependency = resolve(specifier, importer)
    const existingVersion = versions[dependency.packageName]
    if (existingVersion && existingVersion !== dependency.version) {
      throw new Error(
        `Conflicting dependency versions for ${dependency.packageName}: ${existingVersion} and ${dependency.version}`
      )
    }
    const existing = resolved.get(specifier)
    // 同一构建不能让裸模块别名随机选择另一个安装树，例如 peer 解析不同的两份实例。
    if (existing && existing.resolvedPath !== dependency.resolvedPath) {
      throw new Error(
        `Conflicting dependency entry for ${specifier}: ${existing.resolvedPath} and ${dependency.resolvedPath}`
      )
    }
    versions[dependency.packageName] = dependency.version
    resolved.set(specifier, dependency)
    if (ownerId && ownerId !== 'system') {
      if (!requirements.has(ownerId)) requirements.set(ownerId, new Set())
      requirements.get(ownerId)!.add(specifier)
    }
    return dependency
  }

  for (const entry of new Map(moduleEntries.map((entry) => [entry.absolutePath, entry])).values()) {
    const sourceText = await fs.readFile(entry.absolutePath, 'utf8')
    const specifiers = collectBareModuleSpecifiers(sourceText, entry.absolutePath)
    const ownerId = resolveDependencyOwner(entry, options?.dependencyDeclarations)
    // 构建钩子生成的 JSX 和 Compiler Runtime 导入在源码中不可见。
    if (ownerId && /\.[jt]sx$/.test(entry.absolutePath)) {
      const jsxImportSource = options?.jsxImportSourceByPlugin?.[ownerId]
      const compilerRuntime = options?.compilerRuntimeByPlugin?.[ownerId]
      if (jsxImportSource) specifiers.add(`${jsxImportSource}/jsx-runtime`)
      if (compilerRuntime) specifiers.add(compilerRuntime)
    }
    for (const specifier of specifiers) {
      if (isApplicationPackageSpecifier(specifier, rootDir, options?.dependencyDeclarations)) continue
      const dependency = add(specifier, entry.absolutePath, ownerId)
      // 已有 React CJS 适配器的 require 必须指向共享实例；从依赖自身解析间接边。
      if (specifier === 'react-dom' || specifier === 'react-dom/client') {
        add('react', dependency.resolvedPath, ownerId)
        if (specifier === 'react-dom/client') {
          add('react-dom', dependency.resolvedPath, ownerId)
          add('scheduler', dependency.resolvedPath, ownerId)
        }
      }
      if (specifier === 'react/jsx-runtime' || specifier === 'react/compiler-runtime') {
        add('react', dependency.resolvedPath, ownerId)
      }
    }
  }

  const imports: LiteWikiImportAliases = Object.create(null)
  const specifiers = [...resolved.keys()].sort()
  const entries = specifiers.map((specifier): ModuleEntry => {
    const { resolvedPath, packageEntry, version, commonJs } = resolved.get(specifier)!
    const name = createVendorBundleSlug(specifier, version, packageEntry)
    imports[specifier] = toDependencyPath(`${name}.js`)
    // vendor 公共入口保留原模块的导出 ABI，不以本次有哪些消费者来裁剪。
    return { absolutePath: commonJs ? createVirtualDependencyId({ resolvedPath, specifier }) : resolvedPath, name }
  })

  const requirementsByPlugin = Object.fromEntries(
    [...requirements].map(([ownerId, specifiers]) => {
      const packages: Record<string, { version: string; modules: Record<string, string> }> = Object.create(null)
      for (const specifier of [...specifiers].sort()) {
        const { packageName, version } = resolved.get(specifier)!
        packages[packageName] ??= { version, modules: Object.create(null) }
        packages[packageName].modules[specifier] = imports[specifier]
      }
      return [ownerId, packages]
    })
  )
  return { entries, imports, resolutions: resolved, requirementsByPlugin, specifiers, versions }
}

export async function assertDependencyDeclarations(
  entries: readonly ModuleEntry[],
  rootDir: string,
  declarations: DependencyDeclarations
): Promise<void> {
  const resolve = createDependencyResolver()
  for (const entry of entries) {
    const sourceText = await fs.readFile(entry.absolutePath, 'utf8')
    const ownerId = resolveDependencyOwner(entry, declarations)
    const ownerDependencies = getOwnerDependencies(ownerId, declarations)
    const specifiers = collectBareModuleSpecifiers(sourceText, entry.absolutePath)

    if (/\.[jt]sx$/.test(entry.absolutePath) && ownerId && ownerId !== 'system' && !ownerDependencies.react) {
      throw new Error(`Plugin ${ownerId} contains TSX but does not declare the JSX runtime dependency: react`)
    }

    const owner = ownerId === 'system' ? 'System layer' : `Plugin ${ownerId}`
    for (const specifier of specifiers) {
      const packageName = getBarePackageName(specifier)
      if (!packageName) continue
      if (isApplicationPackageSpecifier(specifier, rootDir, declarations)) {
        if (packageName === '@lite-wiki/core' || packageName === ownerId) continue
        if (ownerId && declarations.pluginDependencies[ownerId]?.includes(packageName)) continue
        throw new Error(`${owner} uses an undeclared plugin dependency: ${specifier}`)
      }
      if (packageName === '@lite-wiki/runtime') continue
      const declaredVersion = ownerDependencies[packageName]
      if (!declaredVersion) throw new Error(`${owner} uses an undeclared third-party dependency: ${specifier}`)
      const { version } = resolve(specifier, entry.absolutePath)
      if (!satisfiesVersion(version, declaredVersion)) {
        throw new Error(`${owner} declares ${packageName}@${declaredVersion}, but the installed version is ${version}.`)
      }
    }
  }
}

export function parseVirtualDependencyId(id: string): VirtualDependencyRequest | null {
  if (!id.startsWith(virtualDependencyPrefix)) {
    return null
  }

  return JSON.parse(decodeURIComponent(id.slice(virtualDependencyPrefix.length))) as VirtualDependencyRequest
}

function collectBareModuleSpecifiers(sourceText: string, fileName: string): Set<string> {
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.ESNext, true)
  const specifiers = new Set<string>()
  const add = (specifier: string) => {
    if (!specifier.startsWith('#') && getBarePackageName(specifier)) specifiers.add(specifier)
  }
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const bindings = clause?.namedBindings
      if (
        clause?.phaseModifier !== ts.SyntaxKind.TypeKeyword &&
        (!clause ||
          clause.name ||
          !bindings ||
          !ts.isNamedImports(bindings) ||
          bindings.elements.length === 0 ||
          bindings.elements.some((element) => !element.isTypeOnly))
      )
        add(node.moduleSpecifier.text)
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.exportClause
      if (
        !node.isTypeOnly &&
        (!clause ||
          !ts.isNamedExports(clause) ||
          clause.elements.length === 0 ||
          clause.elements.some((element) => !element.isTypeOnly))
      )
        add(node.moduleSpecifier.text)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const specifier = node.arguments[0]
      if (specifier && (ts.isStringLiteral(specifier) || ts.isNoSubstitutionTemplateLiteral(specifier)))
        add(specifier.text)
    }
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(sourceFile, visit)
  return specifiers
}

function isApplicationPackageSpecifier(
  specifier: string,
  rootDir: string,
  declarations?: DependencyDeclarations
): boolean {
  const packageName = getBarePackageName(specifier)
  if (!packageName) return false
  const kind = classifyPackage(packageName, rootDir)
  return (
    kind === 'core' ||
    kind === 'plugin' ||
    Boolean(
      declarations &&
      (Object.hasOwn(declarations.plugins, packageName) ||
        Object.values(declarations.pluginDependencies).some((deps) => deps.includes(packageName)))
    )
  )
}

function readPackageKind(packageJsonPath: string): LiteWikiPackageKind {
  try {
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as {
      liteWiki?: { kind?: unknown }
    }
    if (packageJson.liteWiki?.kind === 'plugin') return 'plugin'
  } catch {
    // 无法读取包元数据时按普通外部依赖处理，后续解析阶段会给出具体错误。
  }
  return 'external'
}

type ResolvedDependency = {
  commonJs: boolean
  packageEntry: string
  packageName: string
  resolvedPath: string
  version: string
}

const workerDependencyResolver = new ResolverFactory({ conditionNames: ['worker'], moduleType: true })

export function resolveWorkerSafeDependency(
  specifier: string,
  importer: string
): (ResolveResult & { path: string }) | null {
  // 实体解码库的 worker 导出不依赖 DOM，也可在主线程使用。不改变其他包的解析条件。
  if (specifier !== 'decode-named-character-reference') return null
  const result = workerDependencyResolver.sync(path.dirname(importer), specifier)
  if (!result.path) {
    throw new Error(`Worker-safe dependency ${specifier} cannot be resolved from ${importer}. ${result.error ?? ''}`)
  }
  return { ...result, path: normalizePath(realpathSync(result.path)) }
}

function createDependencyResolver(): (specifier: string, importer: string) => ResolvedDependency {
  const resolver = new ResolverFactory({
    aliasFields: ['browser'],
    conditionNames: ['import', 'browser', 'module', 'production', 'default'],
    mainFields: ['browser', 'module', 'main'],
    moduleType: true
  })
  const resolutions = new Map<string, ResolvedDependency>()
  const versions = new Map<string, string>()
  return (specifier, importer) => {
    const directory = path.dirname(importer)
    const key = `${directory}\0${specifier}`
    const existing = resolutions.get(key)
    if (existing) return existing
    const result = resolveWorkerSafeDependency(specifier, importer) ?? resolver.sync(directory, specifier)
    const packageName = getBarePackageName(specifier)
    if (!packageName || !result.path || !result.packageJsonPath) {
      throw new Error(`Runtime dependency ${specifier} cannot be resolved from ${importer}. ${result.error ?? ''}`)
    }
    const packageFile = realpathSync(result.packageJsonPath)
    const resolvedPath = normalizePath(realpathSync(result.path))
    const packageEntry = normalizePath(path.relative(path.dirname(packageFile), resolvedPath))
    let version = versions.get(packageFile)
    if (!version) {
      const pkg = JSON.parse(readFileSync(packageFile, 'utf8')) as { name?: unknown; version?: unknown }
      if (pkg.name !== packageName || typeof pkg.version !== 'string' || pkg.version.trim() === '') {
        throw new Error(`Invalid dependency package metadata for ${specifier}: ${packageFile}`)
      }
      version = pkg.version
      versions.set(packageFile, version)
    }
    // 无 type 声明的旧包也可能提供 ESM 的 module 入口，不能在 Build Host 求值来猜格式。
    const commonJs =
      result.moduleType !== 'module' &&
      (result.moduleType !== undefined ||
        !ts.isExternalModule(
          ts.createSourceFile(resolvedPath, readFileSync(resolvedPath, 'utf8'), ts.ScriptTarget.ESNext)
        ))
    const dependency = { commonJs, packageEntry, packageName, resolvedPath, version }
    resolutions.set(key, dependency)
    return dependency
  }
}

function resolveDependencyOwner(entry: ModuleEntry, declarations?: DependencyDeclarations): string | null {
  if (!declarations) return null
  const normalizedEntryName = normalizePath(entry.name)
  const sourceDirectory = Object.keys(declarations.pluginIdsBySourceDirectory)
    // 最长前缀优先，防止外层目录抢先匹配嵌套插件。
    .toSorted((left, right) => right.length - left.length)
    .find((candidate) => normalizedEntryName === candidate || normalizedEntryName.startsWith(`${candidate}/`))
  if (!sourceDirectory) return 'system'
  return declarations.pluginIdsBySourceDirectory[sourceDirectory] ?? 'system'
}

function getOwnerDependencies(
  ownerId: string | null,
  declarations: DependencyDeclarations
): Readonly<Record<string, string>> {
  if (!ownerId || ownerId === 'system') return declarations.system
  return declarations.plugins[ownerId] ?? {}
}

export function getBarePackageName(specifier: string): string | null {
  if (/^(?:[./#]|\$:\/|[\w+.-]+:)/.test(specifier) || path.isAbsolute(specifier)) return null

  if (specifier.startsWith('@')) {
    const [scope, name] = specifier.split('/', 3)
    return scope && name ? `${scope}/${name}` : null
  }

  const [name] = specifier.split('/', 2)
  return name || null
}

function satisfiesVersion(actualVersion: string, versionRange: string): boolean {
  // 只实现 npm 最常用的三种范围写法；其余（||、>= 等）按不满足处理并报错——宁可误报也不放过声明漂移。
  const actual = parseVersion(actualVersion)
  const declaredRange = versionRange.trim()
  const workspace = declaredRange.startsWith('workspace:')
  const range = workspace ? declaredRange.slice('workspace:'.length) : declaredRange
  if (!actual) return false
  // 普通 workspace 包也可作为 vendor 依赖；* / ^ / ~ 简写以已安装的本地版本为准。
  if (workspace && ['*', '^', '~'].includes(range)) return true
  if (range === '' || range === '*') return true
  if (range.startsWith('^')) {
    const expected = parseVersion(range.slice(1))
    return expected !== null && compareVersions(actual, expected) >= 0 && actual.major === expected.major
  }
  if (range.startsWith('~')) {
    const expected = parseVersion(range.slice(1))
    return (
      expected !== null &&
      compareVersions(actual, expected) >= 0 &&
      actual.major === expected.major &&
      actual.minor === expected.minor
    )
  }
  const expected = parseVersion(range)
  return expected !== null && compareVersions(actual, expected) === 0
}

function parseVersion(value: string): { major: number; minor: number; patch: number } | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value.trim())
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3])
  }
}

function compareVersions(
  left: { major: number; minor: number; patch: number },
  right: { major: number; minor: number; patch: number }
): number {
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch
}

function createVirtualDependencyId(request: VirtualDependencyRequest): string {
  return `${virtualDependencyPrefix}${encodeURIComponent(JSON.stringify(request))}`
}

function createVendorBundleSlug(specifier: string, version: string, packageEntry: string): string {
  const baseName = specifier.replace(/^@/, '').replace(/[^a-zA-Z0-9.-]+/g, '-')
  // 用包内相对入口而不是安装目录；同版本、同入口的独立构建可复用此资源。
  const hash = createHash('sha256').update(`${specifier}\0${version}\0${packageEntry}`).digest('hex').slice(0, 16)
  return `${baseName}-${hash}`
}
