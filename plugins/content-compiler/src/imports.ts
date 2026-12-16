import { applySourceEdits, iterateModuleRequests, rewriteModuleRequests, type SourceEdit } from '@lite-wiki/runtime'

/**
 * 标准导入属性的编译器通行证：MDX/JSX 编译器尚不支持 import attributes 语法，
 * 编译前把 attributes 暂时编码进模块说明符，编译后再恢复。
 */
const compilerAttributeSpecifierPrefix = 'litewiki-attributes:'

/** 将标准 import attributes 暂时编码为模块 specifier，绕过当前 MDX/JSX 编译器的语法限制。 */
export function normalizeModuleAttributesForCompiler(source: string): string {
  return rewriteModuleRequests(
    source,
    (request) =>
      request.attributeEntries.length > 0
        ? `${compilerAttributeSpecifierPrefix}${encodeURIComponent(
            JSON.stringify({
              entries: request.attributeEntries.map(({ key, value }) => ({ key, value })),
              specifier: request.specifier
            })
          )}`
        : null,
    { removeAllAttributes: true }
  )
}

/** 恢复编译器阶段暂存的标准 import attributes；LiteWiki 专用 attribute 不会在这里重新出现。 */
export function restoreModuleAttributesAfterCompiler(source: string): string {
  const edits: SourceEdit[] = []
  for (const request of iterateModuleRequests(source)) {
    if (!request.specifier.startsWith(compilerAttributeSpecifierPrefix)) continue
    let decoded: { entries: Array<{ key: string; value: string }>; specifier: string }
    try {
      decoded = JSON.parse(
        decodeURIComponent(request.specifier.slice(compilerAttributeSpecifierPrefix.length))
      ) as typeof decoded
    } catch {
      continue
    }
    const attributeText = decoded.entries.map(({ key, value }) => `${key}: ${JSON.stringify(value)}`).join(', ')
    const quote = source[request.specifierStart - 1]
    const escapedSpecifier =
      quote === '`'
        ? decoded.specifier.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${')
        : quote === "'" || quote === '"'
          ? decoded.specifier.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`)
          : decoded.specifier
    edits.push({
      end: request.specifierEnd,
      replacement: escapedSpecifier,
      start: request.specifierStart
    })
    edits.push({
      end: request.specifierEnd + 1,
      replacement:
        request.attributeSyntax === 'dynamic' ? `, { with: { ${attributeText} } }` : ` with { ${attributeText} }`,
      start: request.specifierEnd + 1
    })
  }
  return applySourceEdits(source, edits)
}
