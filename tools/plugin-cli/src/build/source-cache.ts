/** 一次构建会话内共享的源码读取与裸导入符解析缓存：模块闭包收集、依赖声明分析等阶段复用，避免同一文件重复读盘和建 AST。 */
import ts from '@typescript/typescript6'
import fs from 'node:fs/promises'
import path from 'node:path'

export type SourceTextCache = {
  read(file: string): Promise<string>
  collectBareModuleSpecifiers(file: string): Promise<Set<string>>
}

export function createSourceTextCache(): SourceTextCache {
  const texts = new Map<string, Promise<string>>()
  const specifierSets = new Map<string, Promise<Set<string>>>()
  const read = (file: string): Promise<string> => {
    let text = texts.get(file)
    if (text === undefined) {
      text = fs.readFile(file, 'utf8')
      texts.set(file, text)
    }
    return text
  }
  return {
    read,
    collectBareModuleSpecifiers(file: string): Promise<Set<string>> {
      let specifiers = specifierSets.get(file)
      if (specifiers === undefined) {
        specifiers = read(file).then((text) => collectBareModuleSpecifiers(text, file))
        specifierSets.set(file, specifiers)
      }
      return specifiers
    }
  }
}

/** 解析源码中的运行时裸导入说明符（跳过 type-only 导入）。 */
export function collectBareModuleSpecifiers(sourceText: string, fileName: string): Set<string> {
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
