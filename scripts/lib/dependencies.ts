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

type VirtualDependencyRequest = {
  exportMode: 'reexport' | 'require'
  exportNames: string[]
  resolvedPath: string
}

export async function collectDependencyBuildPlan(
  moduleEntries: ModuleEntry[],
  rootDir: string,
  options?: {
    additionalSpecifiers?: string[]
    jsxImportSource?: string
  }
): Promise<DependencyBuildPlan> {
  const specifiers = new Set<string>()

  for (const entry of moduleEntries) {
    const sourceText = await fs.readFile(entry.absolutePath, 'utf8')
    for (const specifier of collectBareModuleSpecifiers(sourceText, entry.absolutePath)) {
      specifiers.add(specifier)
    }

    if (path.extname(entry.absolutePath) === '.tsx' && options?.jsxImportSource) {
      specifiers.add(`${options.jsxImportSource}/jsx-runtime`)
    }
  }

  for (const specifier of options?.additionalSpecifiers ?? []) {
    specifiers.add(specifier)
  }

  const resolvedSpecifiers = [...specifiers].sort((a, b) => a.localeCompare(b))
  if (resolvedSpecifiers.length === 0) {
    return {
      entries: [],
      imports: {},
      specifiers: []
    }
  }

  const resolveFromRoot = createRequire(path.join(rootDir, 'package.json'))
  const importResolveParent = pathToFileURL(path.join(rootDir, 'package.json')).href
  const entries: ModuleEntry[] = []
  const imports: LiteWikiImportAliases = {}
  const bundlesByKey = new Map<string, string>()

  for (const specifier of resolvedSpecifiers) {
    const resolvedPath = normalizePath(await resolveDependency(resolveFromRoot, specifier, importResolveParent))
    const bundleKey = `${specifier}\0${resolvedPath}`
    let modulePath = bundlesByKey.get(bundleKey)

    if (!modulePath) {
      const exportMetadata = inspectDependencyExports(resolveFromRoot, resolvedPath)
      const outputName = `${dependencyPackageDirectory}/${createVendorBundleSlug(specifier, resolvedPath)}`
      modulePath = toDependencyPath(`${outputName}.js`)
      bundlesByKey.set(bundleKey, modulePath)
      entries.push({
        absolutePath: createVirtualDependencyId({
          resolvedPath,
          exportNames: exportMetadata.exportNames,
          exportMode: exportMetadata.exportMode
        }),
        name: outputName
      })
    }

    imports[specifier] = modulePath
  }

  return {
    entries,
    imports,
    specifiers: resolvedSpecifiers
  }
}

export function parseVirtualDependencyId(id: string): VirtualDependencyRequest | null {
  if (!id.startsWith(virtualDependencyPrefix)) {
    return null
  }

  return JSON.parse(decodeURIComponent(id.slice(virtualDependencyPrefix.length))) as VirtualDependencyRequest
}

function collectBareModuleSpecifiers(sourceText: string, fileName: string): string[] {
  const scriptKind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.ESNext, true, scriptKind)
  const specifiers: string[] = []

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      maybePushSpecifier(specifiers, node.moduleSpecifier.text)
    }

    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      maybePushSpecifier(specifiers, node.moduleSpecifier.text)
    }

    if (
      ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length === 1
      && ts.isStringLiteral(node.arguments[0])
    ) {
      maybePushSpecifier(specifiers, node.arguments[0].text)
    }

    ts.forEachChild(node, visit)
  }

  ts.forEachChild(sourceFile, visit)
  return specifiers
}

function maybePushSpecifier(specifiers: string[], specifier: string) {
  if (isBareModuleSpecifier(specifier)) {
    specifiers.push(specifier)
  }
}

function isBareModuleSpecifier(specifier: string): boolean {
  return !specifier.startsWith('./')
    && !specifier.startsWith('../')
    && !specifier.startsWith('/')
    && !specifier.startsWith('$:/')
    && !specifier.startsWith('#')
    && !path.isAbsolute(specifier)
}

async function resolveDependency(
  resolveFromRoot: NodeJS.Require,
  specifier: string,
  importResolveParent: string,
): Promise<string> {
  try {
    return normalizePath(fileURLToPath(await import.meta.resolve(specifier, importResolveParent)))
  } catch (importResolveError) {
    try {
      return resolveFromRoot.resolve(specifier)
    } catch (requireResolveError) {
      throw new Error(`运行时依赖 ${specifier} 无法从项目根目录解析。`, {
        cause: importResolveError instanceof Error ? importResolveError : requireResolveError,
      })
    }
  }
}

function inspectDependencyExports(
  requireFromRoot: NodeJS.Require,
  resolvedPath: string
): {
  exportMode: VirtualDependencyRequest['exportMode']
  exportNames: string[]
} {
  try {
    const loadedModule = requireFromRoot(resolvedPath) as Record<string, unknown>
    const exportNames = Object.keys(loadedModule).filter(isSafeExportName)
    return {
      exportMode: 'require',
      exportNames
    }
  } catch {
    return {
      exportMode: 'reexport',
      exportNames: []
    }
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
  const hash = createHash('sha256').update(`${specifier}\0${resolvedPath}`).digest('hex').slice(0, 8)
  return `${baseName}-${hash}`
}

function isSafeExportName(name: string): boolean {
  return name !== '__esModule'
    && name !== 'default'
    && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
}
