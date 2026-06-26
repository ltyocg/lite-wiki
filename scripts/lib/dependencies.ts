import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import ts from 'typescript'
import {normalizePath, toDependencyPath} from './paths.ts'
import type {LiteWikiImportAliases, ModuleEntry} from './types.ts'

const dependencyPackageDirectory = 'packages'
export const virtualDependencyPrefix = 'virtual:dependency:'

export type DependencyBuildPlan = {
  entries: ModuleEntry[]
  imports: LiteWikiImportAliases
  specifiers: string[]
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
}

export async function collectDependencyBuildPlan(
  moduleEntries: ModuleEntry[],
  rootDir: string,
  options?: {
    additionalSpecifiers?: string[]
    jsxImportSource?: string
  },
): Promise<DependencyBuildPlan> {
  const usagesBySpecifier = new Map<string, DependencyUsage>()

  for (const entry of moduleEntries) {
    const sourceText = await fs.readFile(entry.absolutePath, 'utf8')
    mergeDependencyUsages(
      usagesBySpecifier,
      collectBareModuleUsages(sourceText, entry.absolutePath),
    )

    if (path.extname(entry.absolutePath) === '.tsx' && options?.jsxImportSource) {
      const jsxRuntimeSpecifier = `${options.jsxImportSource}/jsx-runtime`
      markDependencyNeedsAllExports(usagesBySpecifier, jsxRuntimeSpecifier)
    }
  }

  for (const specifier of options?.additionalSpecifiers ?? []) {
    markDependencyNeedsAllExports(usagesBySpecifier, specifier)
  }

  const resolvedSpecifiers = [...usagesBySpecifier.keys()].sort((a, b) => a.localeCompare(b))
  if (resolvedSpecifiers.length === 0) {
    return {
      entries: [],
      imports: {},
      specifiers: [],
    }
  }

  const resolveFromRoot = createRequire(path.join(rootDir, 'package.json'))
  const importResolveParent = pathToFileURL(path.join(rootDir, 'package.json')).href
  const entries: ModuleEntry[] = []
  const imports: LiteWikiImportAliases = {}
  const bundlesByKey = new Map<string, string>()

  for (const specifier of resolvedSpecifiers) {
    const usage = usagesBySpecifier.get(specifier) ?? createDependencyUsage()
    const resolvedPath = normalizePath(
      await resolveDependency(resolveFromRoot, specifier, importResolveParent),
    )
    const bundleKey = `${specifier}\0${resolvedPath}`
    let modulePath = bundlesByKey.get(bundleKey)

    if (!modulePath) {
      const exportMode = inspectDependencyExportMode(resolveFromRoot, resolvedPath)
      const outputName = `${dependencyPackageDirectory}/${createVendorBundleSlug(specifier, resolvedPath)}`
      modulePath = toDependencyPath(`${outputName}.js`)
      bundlesByKey.set(bundleKey, modulePath)
      entries.push({
        absolutePath: createVirtualDependencyId({
          resolvedPath,
          exportMode,
          hasSideEffectImport: usage.hasSideEffectImport,
          namedExports: [...usage.namedExports].sort((left, right) => left.localeCompare(right)),
          needsAllExports: usage.needsAllExports,
          needsDefaultExport: usage.needsDefaultExport,
        }),
        name: outputName,
      })
    }

    imports[specifier] = modulePath
  }

  return {
    entries,
    imports,
    specifiers: resolvedSpecifiers,
  }
}

export function parseVirtualDependencyId(id: string): VirtualDependencyRequest | null {
  if (!id.startsWith(virtualDependencyPrefix)) {
    return null
  }

  return JSON.parse(
    decodeURIComponent(id.slice(virtualDependencyPrefix.length)),
  ) as VirtualDependencyRequest
}

function collectBareModuleUsages(
  sourceText: string,
  fileName: string,
): Map<string, DependencyUsage> {
  const scriptKind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.ESNext,
    true,
    scriptKind,
  )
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
      if (!isBareModuleSpecifier(specifier) || node.importClause?.isTypeOnly) {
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
      (ts.isStringLiteral(node.arguments[0]) ||
        ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))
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
        (ts.isStringLiteral(node.argumentExpression) ||
          ts.isNoSubstitutionTemplateLiteral(node.argumentExpression))
      ) {
        addNamedExport(specifier, node.argumentExpression.text)
      } else {
        ensureUsage(specifier).needsAllExports = true
      }
      return
    }

    if (
      ts.isIdentifier(node) &&
      namespaceBindings.has(node.text) &&
      isUnsafeNamespaceReference(node)
    ) {
      ensureUsage(namespaceBindings.get(node.text)!).needsAllExports = true
      return
    }

    ts.forEachChild(node, collectNamespaceUsage)
  }

  ts.forEachChild(sourceFile, collectImports)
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

async function resolveDependency(
  resolveFromRoot: NodeJS.Require,
  specifier: string,
  importResolveParent: string,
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
      throw new Error(`运行时依赖 ${specifier} 无法从项目根目录解析。`, {
        cause: requireResolveError,
      })
    }
  }
}

async function resolvePreferredModulePath(
  resolveFromRoot: NodeJS.Require,
  specifier: string,
): Promise<string | null> {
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

function tryResolvePackageJson(
  resolveFromRoot: NodeJS.Require,
  packageName: string,
): string | null {
  try {
    return resolveFromRoot.resolve(`${packageName}/package.json`)
  } catch {
    return null
  }
}

function getBarePackageName(specifier: string): string | null {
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

function inspectDependencyExportMode(
  requireFromRoot: NodeJS.Require,
  resolvedPath: string,
): VirtualDependencyRequest['exportMode'] {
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
  const baseName = specifier
    .replace(/^@/, '')
    .replace(/[\\/]+/g, '-')
    .replace(/[^a-zA-Z0-9.-]+/g, '-')
  const hash = createHash('sha256')
    .update(`${specifier}\0${resolvedPath}`)
    .digest('hex')
    .slice(0, 8)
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
    needsDefaultExport: false,
  }
}

function markDependencyNeedsAllExports(
  usagesBySpecifier: Map<string, DependencyUsage>,
  specifier: string,
) {
  const usage = usagesBySpecifier.get(specifier) ?? createDependencyUsage()
  usage.hasSideEffectImport = true
  usage.needsAllExports = true
  usagesBySpecifier.set(specifier, usage)
}

function mergeDependencyUsages(
  target: Map<string, DependencyUsage>,
  source: Map<string, DependencyUsage>,
) {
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
  const parent = node.parent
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
