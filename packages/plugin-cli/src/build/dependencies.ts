// 插件 CLI 与应用构建共用的依赖分析器。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'
import type { ModuleEntry } from './collect.ts'
import { normalizePath, toDependencyPath } from './paths.ts'

export const virtualDependencyPrefix = 'virtual:dependency:'

type LiteWikiImportAliases = Record<string, string>

export type DependencyBuildPlan = {
  entries: ModuleEntry[]
  imports: LiteWikiImportAliases
  specifiers: string[]
  versions: Readonly<Record<string, string>>
}

export type DependencyDeclarations = {
  pluginIdsBySourceDirectory: Readonly<Record<string, string>>
  plugins: Readonly<Record<string, Readonly<Record<string, string>>>>
  system: Readonly<Record<string, string>>
}

export type DependencyPluginDefinition = {
  dependencies?: Readonly<Record<string, string>>
  id: string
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

  const resolveFromRoot = createRequire(path.join(rootDir, 'package.json'))
  const packageJsonPath = tryResolvePackageJson(resolveFromRoot, packageName)
  const kind = packageJsonPath ? readPackageKind(packageJsonPath) : 'external'
  packageKindCache.set(cacheKey, kind)
  return kind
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
    system: systemDependencies
  }
}

type DependencyUsage = {
  hasSideEffectImport: boolean
  namedExports: Set<string>
  needsAllExports: boolean
  needsDefaultExport: boolean
}

type VirtualDependencyRequest = {
  exportMode: 'reexport' | 'require'
  hasSideEffectImport: boolean
  namedExports: string[]
  needsAllExports: boolean
  needsDefaultExport: boolean
  resolvedPath: string
  specifier: string
}

export async function collectDependencyBuildPlan(
  moduleEntries: ModuleEntry[],
  rootDir: string,
  options?: DependencyBuildOptions
): Promise<DependencyBuildPlan> {
  const usagesBySpecifier = new Map<string, DependencyUsage>()
  const importerBySpecifier = new Map<string, string>()

  for (const entry of moduleEntries) {
    const sourceText = await fs.readFile(entry.absolutePath, 'utf8')
    const usages = collectBareModuleUsages(sourceText, entry.absolutePath)
    mergeDependencyUsages(usagesBySpecifier, usages)
    for (const specifier of usages.keys()) importerBySpecifier.set(specifier, entry.absolutePath)

    const ownerId = resolveDependencyOwner(entry, options?.dependencyDeclarations)
    // TSX 编译后会隐式引入 jsx-runtime / compiler-runtime，源码里看不到 import，必须按入口扩展名补标记。
    const jsxImportSource = ownerId ? options?.jsxImportSourceByPlugin?.[ownerId] : undefined
    if (['.tsx', '.jsx'].includes(path.extname(entry.absolutePath)) && jsxImportSource) {
      const jsxRuntimeSpecifier = `${jsxImportSource}/jsx-runtime`
      markDependencyNeedsAllExports(usagesBySpecifier, jsxRuntimeSpecifier)
      importerBySpecifier.set(jsxRuntimeSpecifier, entry.absolutePath)
    }

    const compilerRuntimeSpecifier = ownerId ? options?.compilerRuntimeByPlugin?.[ownerId] : undefined
    if (['.tsx', '.jsx'].includes(path.extname(entry.absolutePath)) && compilerRuntimeSpecifier) {
      markDependencyNeedsAllExports(usagesBySpecifier, compilerRuntimeSpecifier)
      importerBySpecifier.set(compilerRuntimeSpecifier, entry.absolutePath)
    }
  }

  for (const specifier of usagesBySpecifier.keys()) {
    if (isRuntimePackageSpecifier(specifier, rootDir)) markDependencyNeedsAllExports(usagesBySpecifier, specifier)
  }

  const resolveFromRoot = createRequire(path.join(rootDir, 'package.json'))
  const importResolveParent = pathToFileURL(path.join(rootDir, 'package.json')).href
  const resolvedSpecifierSet = new Set(
    usagesBySpecifier.keys().filter((specifier) => !isApplicationPackageSpecifier(specifier, rootDir))
  )
  // react-dom 的 CJS 源码在运行时 require scheduler，静态 import 分析看不到，需要手动补进构建计划。
  if (resolvedSpecifierSet.has('react-dom') || resolvedSpecifierSet.has('react-dom/client')) {
    try {
      const importer = importerBySpecifier.get('react-dom') ?? importerBySpecifier.get('react-dom/client')
      const resolveFromImporter = importer ? createRequire(importer) : resolveFromRoot
      const resolveParent = importer ? pathToFileURL(importer).href : importResolveParent
      await resolveDependency(resolveFromImporter, 'scheduler', resolveParent)
      resolvedSpecifierSet.add('scheduler')
      if (importer) importerBySpecifier.set('scheduler', importer)
    } catch {
      // React DOM 依赖的 scheduler 无法解析时，保留原始依赖错误路径。
    }
  }
  const resolvedSpecifiers = [...resolvedSpecifierSet].toSorted((a, b) => a.localeCompare(b))
  if (resolvedSpecifiers.length === 0) {
    return {
      entries: [],
      imports: {},
      specifiers: [],
      versions: {}
    }
  }

  const entries: ModuleEntry[] = []
  const imports: LiteWikiImportAliases = {}
  const versions: Record<string, string> = {}
  const bundlesByKey = new Map<string, string>()

  for (const specifier of resolvedSpecifiers) {
    const usage = usagesBySpecifier.get(specifier) ?? createDependencyUsage()
    const importer = importerBySpecifier.get(specifier)
    const resolveFromImporter = importer ? createRequire(importer) : resolveFromRoot
    const resolveParent = importer ? pathToFileURL(importer).href : importResolveParent
    const resolvedPath = normalizePath(await resolveDependency(resolveFromImporter, specifier, resolveParent))
    const packageName = getBarePackageName(specifier)
    if (packageName && !versions[packageName]) {
      const packageJsonPath =
        tryResolvePackageJson(resolveFromImporter, packageName) ??
        tryResolvePackageJson(resolveFromRoot, packageName) ??
        findNearestPackageJson(path.dirname(resolvedPath))
      if (!packageJsonPath) throw new Error('Dependency package.json cannot be resolved: ' + packageName)
      const packageJson = JSON.parse(await fs.readFile(packageJsonPath, 'utf8')) as { version?: unknown }
      if (typeof packageJson.version !== 'string' || packageJson.version.trim() === '') {
        throw new Error('Dependency package version is missing: ' + packageName)
      }
      versions[packageName] = packageJson.version
    }
    // 同一 specifier+解析路径只打包一份，多个引用方共享同一 vendor 资源。
    const bundleKey = `${specifier}\0${resolvedPath}`
    let modulePath = bundlesByKey.get(bundleKey)

    if (!modulePath) {
      const exportMode = inspectDependencyExportMode(resolveFromRoot, resolvedPath)
      const outputName = createVendorBundleSlug(specifier, resolvedPath)
      modulePath = toDependencyPath(`${outputName}.js`)
      bundlesByKey.set(bundleKey, modulePath)
      entries.push({
        absolutePath: createVirtualDependencyId({
          resolvedPath,
          specifier,
          exportMode,
          hasSideEffectImport: usage.hasSideEffectImport,
          namedExports: [...usage.namedExports].toSorted((left, right) => left.localeCompare(right)),
          needsAllExports: usage.needsAllExports,
          needsDefaultExport: usage.needsDefaultExport
        }),
        name: outputName
      })
    }

    imports[specifier] = modulePath
  }

  return {
    entries,
    imports,
    specifiers: resolvedSpecifiers,
    versions
  }
}

export async function assertDependencyDeclarations(
  entries: readonly ModuleEntry[],
  rootDir: string,
  declarations: DependencyDeclarations
): Promise<void> {
  const resolveFromRoot = createRequire(path.join(rootDir, 'package.json'))
  const checkedPackages = new Set<string>()

  for (const entry of entries) {
    const sourceText = await fs.readFile(entry.absolutePath, 'utf8')
    const ownerId = resolveDependencyOwner(entry, declarations)
    const ownerDependencies = getOwnerDependencies(ownerId, declarations)
    const usages = collectBareModuleUsages(sourceText, entry.absolutePath)
    const resolveFromEntry = createRequire(path.join(path.dirname(entry.absolutePath), 'package.json'))

    if (['.tsx', '.jsx'].includes(path.extname(entry.absolutePath)) && ownerId && ownerId !== 'system') {
      const jsxPackage = 'react'
      if (!ownerDependencies[jsxPackage]) {
        throw new Error(`Plugin ${ownerId} contains TSX but does not declare the JSX runtime dependency: ${jsxPackage}`)
      }
    }

    for (const specifier of usages.keys()) {
      if (isLiteWikiPackageSpecifier(specifier, rootDir)) continue
      const packageName = getBarePackageName(specifier)
      if (!packageName) continue
      const declaredVersion = ownerDependencies[packageName]
      if (!declaredVersion) {
        throw new Error(
          `${ownerId === 'system' ? 'System layer' : `Plugin ${ownerId}`} uses an undeclared third-party dependency: ${specifier}`
        )
      }

      // 版本核对按「包+声明版本」缓存，同一组合只读一次 package.json。
      if (checkedPackages.has(`${packageName}\0${declaredVersion}`)) continue
      const packageJsonPath =
        tryResolvePackageJson(resolveFromEntry, packageName) ?? tryResolvePackageJson(resolveFromRoot, packageName)
      if (!packageJsonPath)
        throw new Error(`Third-party dependency ${packageName} cannot be resolved from the project root.`)
      const packageJson = JSON.parse(await fs.readFile(packageJsonPath, 'utf8')) as { version?: unknown }
      if (typeof packageJson.version !== 'string' || !satisfiesVersion(packageJson.version, declaredVersion)) {
        throw new Error(
          `${ownerId === 'system' ? 'System layer' : `Plugin ${ownerId}`} declares ${packageName}@${declaredVersion}, ` +
            `but the installed version is ${String(packageJson.version ?? 'unknown')}.`
        )
      }
      checkedPackages.add(`${packageName}\0${declaredVersion}`)
    }
  }
}

export function parseVirtualDependencyId(id: string): VirtualDependencyRequest | null {
  if (!id.startsWith(virtualDependencyPrefix)) {
    return null
  }

  return JSON.parse(decodeURIComponent(id.slice(virtualDependencyPrefix.length))) as VirtualDependencyRequest
}

function collectBareModuleUsages(sourceText: string, fileName: string): Map<string, DependencyUsage> {
  const scriptKind = fileName.endsWith('.tsx') || fileName.endsWith('.jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.ESNext, true, scriptKind)
  const usages = new Map<string, DependencyUsage>()
  const namespaceBindings = new Map<string, string>()

  const ensureUsage = (specifier: string) => {
    let usage = usages.get(specifier)
    if (!usage) {
      usage = createDependencyUsage()
      usages.set(specifier, usage)
    }

    return usage
  }

  const addNamedExport = (specifier: string, exportName: string) => {
    const usage = ensureUsage(specifier)
    if (!isSafeExportName(exportName)) {
      usage.needsAllExports = true
      return
    }

    usage.namedExports.add(exportName)
  }

  const collectImports = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const specifier = node.moduleSpecifier.text
      if (!isBareModuleSpecifier(specifier) || node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword) {
        return
      }

      const usage = ensureUsage(specifier)
      usage.hasSideEffectImport = true

      if (!node.importClause) {
        return
      }

      if (node.importClause.name) {
        usage.needsDefaultExport = true
      }

      const namedBindings = node.importClause.namedBindings
      if (namedBindings && ts.isNamespaceImport(namedBindings)) {
        namespaceBindings.set(namedBindings.name.text, specifier)
      } else if (namedBindings && ts.isNamedImports(namedBindings)) {
        for (const element of namedBindings.elements) {
          if (element.isTypeOnly) {
            continue
          }

          addNamedExport(specifier, element.propertyName?.text ?? element.name.text)
        }
      }
    }

    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      !node.isTypeOnly
    ) {
      const specifier = node.moduleSpecifier.text
      if (!isBareModuleSpecifier(specifier)) {
        return
      }

      const usage = ensureUsage(specifier)
      if (!node.exportClause) {
        usage.needsAllExports = true
        return
      }

      if (ts.isNamedExports(node.exportClause)) {
        for (const element of node.exportClause.elements) {
          addNamedExport(specifier, element.propertyName?.text ?? element.name.text)
        }
      }
    }

    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      (ts.isStringLiteral(node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))
    ) {
      const specifier = node.arguments[0].text
      if (isBareModuleSpecifier(specifier)) {
        ensureUsage(specifier).needsAllExports = true
      }
    }

    ts.forEachChild(node, collectImports)
  }

  const collectNamespaceUsage = (node: ts.Node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      namespaceBindings.has(node.expression.text)
    ) {
      addNamedExport(namespaceBindings.get(node.expression.text)!, node.name.text)
      return
    }

    if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      namespaceBindings.has(node.expression.text)
    ) {
      const specifier = namespaceBindings.get(node.expression.text)!
      if (
        node.argumentExpression &&
        (ts.isStringLiteral(node.argumentExpression) || ts.isNoSubstitutionTemplateLiteral(node.argumentExpression))
      ) {
        addNamedExport(specifier, node.argumentExpression.text)
      } else {
        ensureUsage(specifier).needsAllExports = true
      }
      return
    }

    if (ts.isIdentifier(node) && namespaceBindings.has(node.text) && isUnsafeNamespaceReference(node)) {
      ensureUsage(namespaceBindings.get(node.text)!).needsAllExports = true
      return
    }

    ts.forEachChild(node, collectNamespaceUsage)
  }

  ts.forEachChild(sourceFile, collectImports)
  // 命名空间成员访问散布在任意表达式里，需要先收集绑定再全树扫第二遍。
  ts.forEachChild(sourceFile, collectNamespaceUsage)
  return usages
}

function isBareModuleSpecifier(specifier: string): boolean {
  return (
    !specifier.startsWith('./') &&
    !specifier.startsWith('../') &&
    !specifier.startsWith('/') &&
    !specifier.startsWith('$:/') &&
    !specifier.startsWith('#') &&
    !path.isAbsolute(specifier)
  )
}

function isLiteWikiPackageSpecifier(specifier: string, rootDir: string): boolean {
  const packageName = getBarePackageName(specifier)
  if (!packageName) return false
  const kind = classifyPackage(packageName, rootDir)
  return kind === 'core' || kind === 'plugin' || kind === 'runtime'
}

function isApplicationPackageSpecifier(specifier: string, rootDir: string): boolean {
  const packageName = getBarePackageName(specifier)
  if (!packageName) return false
  const kind = classifyPackage(packageName, rootDir)
  return kind === 'core' || kind === 'plugin'
}

function isRuntimePackageSpecifier(specifier: string, rootDir: string): boolean {
  const packageName = getBarePackageName(specifier)
  if (!packageName) return false
  return classifyPackage(packageName, rootDir) === 'runtime'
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

async function resolveDependency(
  resolveFromRoot: NodeJS.Require,
  specifier: string,
  importResolveParent: string
): Promise<string> {
  const preferredModulePath = await resolvePreferredModulePath(resolveFromRoot, specifier)
  if (preferredModulePath) {
    return normalizePath(preferredModulePath)
  }

  try {
    return normalizePath(fileURLToPath(await import.meta.resolve(specifier, importResolveParent)))
  } catch {
    try {
      return resolveFromRoot.resolve(specifier)
    } catch (requireResolveError) {
      throw new Error(`Runtime dependency ${specifier} cannot be resolved from the project root.`, {
        cause: requireResolveError
      })
    }
  }
}

async function resolvePreferredModulePath(resolveFromRoot: NodeJS.Require, specifier: string): Promise<string | null> {
  // 优先取 package.json 的 module 字段（ESM 入口），运行时按 ESM 语义执行；解析器默认入口可能是 CJS。
  const packageName = getBarePackageName(specifier)
  if (!packageName || packageName !== specifier) {
    return null
  }

  const packageJsonPath = tryResolvePackageJson(resolveFromRoot, packageName)
  if (!packageJsonPath) {
    return null
  }

  try {
    const packageJson = JSON.parse(await fs.readFile(packageJsonPath, 'utf8')) as {
      module?: unknown
    }
    if (typeof packageJson.module !== 'string' || packageJson.module.trim() === '') {
      return null
    }

    return path.resolve(path.dirname(packageJsonPath), packageJson.module)
  } catch {
    return null
  }
}

function tryResolvePackageJson(resolveFromRoot: NodeJS.Require, packageName: string): string | null {
  try {
    return resolveFromRoot.resolve(`${packageName}/package.json`)
  } catch {
    try {
      let currentDirectory = path.dirname(resolveFromRoot.resolve(packageName))
      while (true) {
        const packageJsonPath = path.join(currentDirectory, 'package.json')
        if (existsSync(packageJsonPath)) return packageJsonPath
        const parentDirectory = path.dirname(currentDirectory)
        if (parentDirectory === currentDirectory) return null
        currentDirectory = parentDirectory
      }
    } catch {
      return null
    }
  }
}

function findNearestPackageJson(startDirectory: string): string | null {
  let currentDirectory = path.resolve(startDirectory)
  while (true) {
    const packageJsonPath = path.join(currentDirectory, 'package.json')
    if (existsSync(packageJsonPath)) return packageJsonPath
    const parentDirectory = path.dirname(currentDirectory)
    if (parentDirectory === currentDirectory) return null
    currentDirectory = parentDirectory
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
  if (!isBareModuleSpecifier(specifier)) {
    return null
  }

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

function inspectDependencyExportMode(
  requireFromRoot: NodeJS.Require,
  resolvedPath: string
): VirtualDependencyRequest['exportMode'] {
  // .mjs 必是 ESM；其余尝试 require：能加载说明是 CJS，需要 module.exports 适配，失败则按纯 ESM 透传。
  if (resolvedPath.endsWith('.mjs')) {
    return 'reexport'
  }

  try {
    requireFromRoot(resolvedPath)
    return 'require'
  } catch {
    return 'reexport'
  }
}

function createVirtualDependencyId(request: VirtualDependencyRequest): string {
  return `${virtualDependencyPrefix}${encodeURIComponent(JSON.stringify(request))}`
}

function createVendorBundleSlug(specifier: string, resolvedPath: string): string {
  // 不同插件声明同一依赖的不同版本会解析到不同文件，hash 让产物名互不冲突且跨构建稳定。
  const baseName = specifier
    .replace(/^@/, '')
    .replace(/[\\/]+/g, '-')
    .replace(/[^a-zA-Z0-9.-]+/g, '-')
  const hash = createHash('sha256').update(`${specifier}\0${resolvedPath}`).digest('hex').slice(0, 8)
  return `${baseName}-${hash}`
}

function isSafeExportName(name: string): boolean {
  return name !== '__esModule' && name !== 'default' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
}

function createDependencyUsage(): DependencyUsage {
  return {
    hasSideEffectImport: false,
    namedExports: new Set<string>(),
    needsAllExports: false,
    needsDefaultExport: false
  }
}

function markDependencyNeedsAllExports(usagesBySpecifier: Map<string, DependencyUsage>, specifier: string) {
  const usage = usagesBySpecifier.get(specifier) ?? createDependencyUsage()
  usage.hasSideEffectImport = true
  usage.needsAllExports = true
  usagesBySpecifier.set(specifier, usage)
}

function mergeDependencyUsages(target: Map<string, DependencyUsage>, source: Map<string, DependencyUsage>) {
  for (const [specifier, usage] of source) {
    const currentUsage = target.get(specifier) ?? createDependencyUsage()
    currentUsage.hasSideEffectImport ||= usage.hasSideEffectImport
    currentUsage.needsAllExports ||= usage.needsAllExports
    currentUsage.needsDefaultExport ||= usage.needsDefaultExport
    for (const exportName of usage.namedExports) {
      currentUsage.namedExports.add(exportName)
    }
    target.set(specifier, currentUsage)
  }
}

function isUnsafeNamespaceReference(node: ts.Identifier): boolean {
  // namespace 标识符被当成整个值使用（传参、比较等）时无法静态枚举成员，只能退化为全量导出。
  const { parent } = node
  if (!parent) {
    return false
  }

  if (ts.isNamespaceImport(parent)) {
    return false
  }

  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
    return false
  }

  if (ts.isElementAccessExpression(parent) && parent.expression === node) {
    return false
  }

  if (ts.isQualifiedName(parent) && parent.left === node) {
    return false
  }

  if (ts.isTypeQueryNode(parent)) {
    return false
  }

  return true
}
