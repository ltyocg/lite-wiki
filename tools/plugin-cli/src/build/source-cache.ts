/** 一次构建会话内共享的源码读取与裸导入符解析缓存：模块闭包收集、依赖声明分析等阶段复用，避免同一文件重复读盘和建 AST。 */
import ts from '@typescript/typescript6'
import fs from 'node:fs/promises'
import path from 'node:path'

export type SourceTextCache = {
  read(file: string): Promise<string>
  readModuleRequests(file: string): Promise<RuntimeModuleRequests>
  collectBareModuleSpecifiers(file: string): Promise<Set<string>>
}

type RuntimeModuleRequests = {
  specifiers: ReadonlySet<string>
  staticSpecifiers: ReadonlySet<string>
  computedImportLine?: number
}

export function createSourceTextCache(): SourceTextCache {
  const texts = new Map<string, Promise<string>>()
  const requests = new Map<string, Promise<RuntimeModuleRequests>>()
  const read = (file: string): Promise<string> => {
    let text = texts.get(file)
    if (text === undefined) {
      text = fs.readFile(file, 'utf8')
      texts.set(file, text)
    }
    return text
  }
  const readModuleRequests = (file: string) => {
    let analysis = requests.get(file)
    if (!analysis) {
      analysis = read(file).then((text) => parseRuntimeModuleRequests(text, file))
      requests.set(file, analysis)
    }
    return analysis
  }
  return {
    read,
    readModuleRequests,
    async collectBareModuleSpecifiers(file: string): Promise<Set<string>> {
      return bareSpecifiers((await readModuleRequests(file)).specifiers)
    }
  }
}

/** 解析源码中的运行时裸导入说明符（跳过 type-only 导入）。 */
export function collectBareModuleSpecifiers(sourceText: string, fileName: string): Set<string> {
  return bareSpecifiers(parseRuntimeModuleRequests(sourceText, fileName).specifiers)
}

function bareSpecifiers(specifiers: ReadonlySet<string>): Set<string> {
  return new Set([...specifiers].filter((specifier) => getBarePackageName(specifier) !== null))
}

/** 浏览器图和共享依赖计划对值导入、再导出、字面量动态导入使用同一份分析。 */
function parseRuntimeModuleRequests(sourceText: string, fileName: string): RuntimeModuleRequests {
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.ESNext, true)
  const specifiers = new Set<string>()
  const staticSpecifiers = new Set<string>()
  const addStatic = (specifier: string) => {
    specifiers.add(specifier)
    staticSpecifiers.add(specifier)
  }
  let computedImportLine: number | undefined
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
        addStatic(node.moduleSpecifier.text)
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.exportClause
      if (
        !node.isTypeOnly &&
        (!clause ||
          !ts.isNamedExports(clause) ||
          clause.elements.length === 0 ||
          clause.elements.some((element) => !element.isTypeOnly))
      )
        addStatic(node.moduleSpecifier.text)
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      !node.isTypeOnly &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      addStatic(node.moduleReference.expression.text)
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      addStatic(node.arguments[0].text)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const specifier = node.arguments[0]
      if (specifier && ts.isStringLiteralLike(specifier)) specifiers.add(specifier.text)
      else computedImportLine ??= sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
    }
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(sourceFile, visit)
  return { specifiers, staticSpecifiers, computedImportLine }
}

/** 裸导入说明符（如 react、@scope/name）的包名；相对、绝对或带协议的说明符返回 null。 */
export function getBarePackageName(specifier: string): string | null {
  if (/^(?:[./#]|\$:\/|[\w+.-]+:)/.test(specifier) || path.isAbsolute(specifier)) return null

  if (specifier.startsWith('@')) {
    const [scope, name] = specifier.split('/', 3)
    return scope && name ? `${scope}/${name}` : null
  }

  const [name] = specifier.split('/', 2)
  return name || null
}
