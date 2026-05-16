import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import path from 'node:path'
import ts from 'typescript'
import {normalizePath, toDependencyPath} from './paths.ts'
import type {
  DiscoveredPlugin,
  LiteWikiDependencyModule,
  LiteWikiDependencyStore,
  LiteWikiImportAliases,
  LiteWikiImportScopes,
  ModuleEntry,
} from './types.ts'

export const dependencyChunkDirectory = 'chunks'
export const virtualVendorPrefix = 'virtual:vendor:'
const dependencyPrefix = '@vendor/'
const runtimePrefix = '@runtime/'
const dependencyPackageDirectory = 'packages'

type VirtualVendorRequest = {
  resolvedPath: string
  specifier: string
}

type VendorBuildPlan = {
  entries: ModuleEntry[]
  pluginImports: Record<string, LiteWikiImportAliases>
}

export function getVendorExternalSpecifiers(plugins: DiscoveredPlugin[]): string[] {
  const specifiers = new Set<string>()

  for (const plugin of plugins) {
    for (const specifier of plugin.runtimeDependencies ?? []) {
      specifiers.add(specifier)
    }
  }

  return [...specifiers]
}

export function collectVendorBuildPlan(plugins: DiscoveredPlugin[]): VendorBuildPlan {
  const entries: ModuleEntry[] = []
  const bundlesByKey = new Map<string, {modulePath: string}>()
  const pluginImports: Record<string, LiteWikiImportAliases> = {}

  for (const plugin of plugins) {
    const imports: LiteWikiImportAliases = {}
    const pluginRequire = createRequire(path.join(plugin.dir, 'plugin.json'))

    for (const specifier of plugin.runtimeDependencies ?? []) {
      const resolvedPath = resolveVendorModulePath(pluginRequire, plugin.id, specifier)
      const key = `${specifier}\0${resolvedPath}`
      let bundle = bundlesByKey.get(key)

      if (!bundle) {
        const outputName = `${dependencyPackageDirectory}/${createVendorBundleSlug(specifier, resolvedPath)}`
        bundle = {
          modulePath: toDependencyPath(`${outputName}.js`),
        }
        bundlesByKey.set(key, bundle)
        entries.push({
          absolutePath: createVirtualVendorId({resolvedPath, specifier}),
          name: outputName,
        })
      }

      imports[specifier] = bundle.modulePath
    }

    if (Object.keys(imports).length > 0) {
      pluginImports[plugin.id] = imports
    }
  }

  return {entries, pluginImports}
}

export function createDependencyStore(
  plugins: DiscoveredPlugin[],
  moduleComponents: LiteWikiDependencyModule[],
  dependencyModules: LiteWikiDependencyModule[],
  pluginImports: Record<string, LiteWikiImportAliases>,
): LiteWikiDependencyStore {
  const scopes: LiteWikiImportScopes = {}

  createPluginDependencyScopes(scopes, plugins, moduleComponents, pluginImports)
  createPrivateDependencyScopes(scopes, dependencyModules)

  return {
    modules: dependencyModules,
    importMap: {
      ...(Object.keys(scopes).length > 0 ? {scopes} : {}),
    },
  }
}

export function parseVirtualVendorId(id: string): VirtualVendorRequest | null {
  if (!id.startsWith(virtualVendorPrefix)) {
    return null
  }

  return JSON.parse(decodeURIComponent(id.slice(virtualVendorPrefix.length))) as VirtualVendorRequest
}

export function isDependencyPath(specifier: string): boolean {
  return specifier.startsWith(dependencyPrefix) || specifier.startsWith(runtimePrefix)
}

function resolveVendorModulePath(pluginRequire: NodeRequire, pluginId: string, specifier: string): string {
  try {
    return normalizePath(pluginRequire.resolve(specifier))
  } catch (error) {
    throw new Error(
      `插件 ${pluginId} 声明的 runtimeDependencies 项 ${specifier} 无法解析。请确认它能从 ${pluginId} 的目录被正常解析。`,
      {cause: error},
    )
  }
}

function createVirtualVendorId(request: VirtualVendorRequest): string {
  return `${virtualVendorPrefix}${encodeURIComponent(JSON.stringify(request))}`
}

function createVendorBundleSlug(specifier: string, resolvedPath: string): string {
  const baseName = specifier
    .replace(/^@/, '')
    .replace(/[\\/]+/g, '-')
    .replace(/[^a-zA-Z0-9.-]+/g, '-')
  const hash = createHash('sha256').update(`${specifier}\0${resolvedPath}`).digest('hex').slice(0, 8)
  return `${baseName}-${hash}`
}

function createPluginDependencyScopes(
  scopes: LiteWikiImportScopes,
  plugins: DiscoveredPlugin[],
  moduleComponents: LiteWikiDependencyModule[],
  pluginImports: Record<string, LiteWikiImportAliases>,
): void {
  for (const plugin of plugins) {
    const imports = pluginImports[plugin.id]
    if (!imports) {
      continue
    }

    for (const component of moduleComponents) {
      if (component.type !== 'application/javascript' || !component.path.startsWith(plugin.modulePathPrefix)) {
        continue
      }

      assignScopeImports(scopes, component.path, imports)
    }
  }
}

function createPrivateDependencyScopes(
  scopes: LiteWikiImportScopes,
  dependencyModules: LiteWikiDependencyModule[],
): void {
  for (const module of dependencyModules) {
    if (module.type !== 'application/javascript') {
      continue
    }

    const imports = [...new Set(collectModuleSpecifiers(module.text, module.path))]
      .filter(isDependencyPath)

    if (imports.length === 0) {
      continue
    }

    assignScopeImports(
      scopes,
      module.path,
      Object.fromEntries(imports.map((specifier) => [specifier, specifier])),
    )
  }
}

function assignScopeImports(
  scopes: LiteWikiImportScopes,
  scopePath: string,
  imports: LiteWikiImportAliases,
): void {
  scopes[scopePath] = {
    ...(scopes[scopePath] ?? {}),
    ...imports,
  }
}

function collectModuleSpecifiers(sourceText: string, fileName: string): string[] {
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS)
  const specifiers: string[] = []

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text)
    }

    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text)
    }

    if (
      ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length === 1
      && ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text)
    }

    ts.forEachChild(node, visit)
  }

  ts.forEachChild(sourceFile, visit)
  return specifiers
}
