import ts from 'typescript'
import {toVirtualPath} from './paths.ts'
import type {DiscoveredPlugin, LiteWikiComponent, LiteWikiImportAliases, LiteWikiImportMap, LiteWikiImportScopes, ModuleEntry} from './types.ts'

export const vendorNamespace = '_deps'
export const vendorChunkDirectory = `${vendorNamespace}/chunks`
export const importMapVirtualPath = toVirtualPath(`${vendorNamespace}/importmap.json`)
export const virtualVendorPrefix = 'virtual:vendor:'
const vendorChunkVirtualDirectory = `${toVirtualPath(vendorChunkDirectory)}/`

export function getVendorExternalSpecifiers(plugins: DiscoveredPlugin[]): string[] {
  const specifiers = new Set<string>()
  for (const plugin of plugins) {
    for (const specifier of plugin.vendors ?? []) {
      specifiers.add(specifier)
    }
  }
  return [...specifiers]
}

export function collectVendorEntries(plugins: DiscoveredPlugin[]): ModuleEntry[] {
  return plugins.flatMap((plugin) =>
    (plugin.vendors ?? []).map((specifier) => ({
      absolutePath: `${virtualVendorPrefix}${specifier}`,
      name: `${vendorNamespace}/${plugin.id}/${specifier}`,
    })),
  )
}

export function createVendorImportAliases(plugins: DiscoveredPlugin[]): LiteWikiImportAliases {
  const aliases: LiteWikiImportAliases = {}
  for (const plugin of plugins) {
    for (const specifier of plugin.vendors ?? []) {
      aliases[specifier] = toVirtualPath(`${vendorNamespace}/${plugin.id}/${specifier}.js`)
    }
  }
  return aliases
}

export function createImportMapComponent(
  importAliases: LiteWikiImportAliases,
  vendorComponents: LiteWikiComponent[],
): LiteWikiComponent {
  const importMap: LiteWikiImportMap = {
    imports: importAliases,
  }
  const scopes = createVendorImportScopes(vendorComponents)

  if (Object.keys(scopes).length > 0) {
    importMap.scopes = scopes
  }

  return {
    path: importMapVirtualPath,
    type: 'application/json',
    text: JSON.stringify(importMap),
  }
}

function createVendorImportScopes(components: LiteWikiComponent[]): LiteWikiImportScopes {
  const scopes: LiteWikiImportScopes = {}

  for (const component of components) {
    if (component.type !== 'application/javascript') {
      continue
    }

    const privateSpecifiers = [...new Set(collectModuleSpecifiers(component.text, component.path))]
      .filter(isVendorPrivateChunkPath)

    if (privateSpecifiers.length === 0) {
      continue
    }

    scopes[component.path] = Object.fromEntries(privateSpecifiers.map((specifier) => [specifier, specifier]))
  }

  return scopes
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

function isVendorPrivateChunkPath(specifier: string): boolean {
  return specifier.startsWith(vendorChunkVirtualDirectory) && specifier.endsWith('.js')
}
