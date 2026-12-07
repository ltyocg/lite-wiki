const fencedCodePattern = /^ {0,3}(`{3,}|~{3,})[^\r\n]*\r?\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*\r?$|(?![\s\S]))/gm
const esmLineStartPattern = /^[ \t]*(?:import|export)\b/

/**
 * 仅对 MDX 中的非围栏代码块且以 import/export 开头的顶层语句块运行改写，
 * 避免 Markdown 正文中的英文撇号（如 It's）被 JS 词法器误判为未闭合字符串。
 */
export function rewriteMdxModuleStatements(source: string, rewriteBlock: (block: string) => string): string {
  let cursor = 0
  let result = ''
  for (const match of source.matchAll(fencedCodePattern)) {
    result += rewriteNonFencedMdx(source.slice(cursor, match.index), rewriteBlock) + match[0]
    cursor = match.index + match[0].length
  }
  return result + rewriteNonFencedMdx(source.slice(cursor), rewriteBlock)
}

function rewriteNonFencedMdx(text: string, rewriteBlock: (block: string) => string): string {
  if (!text) return text
  const lines = text.match(/[^\r\n]*(?:\r?\n|$)/g)?.filter((line) => line.length > 0) ?? []
  const out: string[] = []
  let index = 0

  while (index < lines.length) {
    if (!esmLineStartPattern.test(lines[index]!)) {
      out.push(lines[index]!)
      index += 1
      continue
    }

    const start = index
    let depth = countBraceBalance(lines[index]!)
    index += 1
    while (index < lines.length) {
      const line = lines[index]!
      const trimmed = line.trim()
      if (trimmed === '') {
        if (depth <= 0) break
        index += 1
        continue
      }
      const previousTrimmed = lines[index - 1]!.trimEnd()
      const continuesMultiline =
        depth > 0 ||
        /[,{(*]$/.test(previousTrimmed) ||
        /\b(?:from|as)$/.test(previousTrimmed) ||
        /^[ \t]*(?:from\b|\}|\))/.test(line)
      if (!continuesMultiline && !esmLineStartPattern.test(line)) break
      depth += countBraceBalance(line)
      index += 1
    }
    out.push(rewriteBlock(lines.slice(start, index).join('')))
  }

  return out.join('')
}

function countBraceBalance(line: string): number {
  let balance = 0
  let quote: string | null = null
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index]!
    if (quote) {
      if (ch === '\\') {
        index += 1
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '/' && line[index + 1] === '/') break
    if (ch === '{' || ch === '(' || ch === '[') balance += 1
    else if (ch === '}' || ch === ')' || ch === ']') balance -= 1
  }
  return balance
}
