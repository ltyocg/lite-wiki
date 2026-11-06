/**
 * MDX 编译链需要 document.createElement（其依赖存在模块级 DOM 访问）；Worker 环境没有
 * document，垫一个最小的只读 shim。必须作为 mdx-handler 的第一个 import，保证在
 * @mdx-js/mdx 的模块级代码之前执行。
 */

const globalScope = globalThis as Record<string, unknown>

if (typeof globalScope.document === 'undefined') {
  const workerDocument = {
    createElement() {
      let innerHtml = ''
      return {
        get innerHTML() {
          return innerHtml
        },
        set innerHTML(value: string) {
          innerHtml = value
        },
        get textContent() {
          return decodeHtmlCharacterReferences(innerHtml)
        }
      }
    }
  }

  globalScope.document = workerDocument
}

function decodeHtmlCharacterReferences(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|apos|gt|lt|nbsp|quot);/gi, (match, reference: string) => {
    if (reference.toLowerCase() === 'amp') return '&'
    if (reference.toLowerCase() === 'apos') return '\''
    if (reference.toLowerCase() === 'gt') return '>'
    if (reference.toLowerCase() === 'lt') return '<'
    if (reference.toLowerCase() === 'nbsp') return ' '
    if (reference.toLowerCase() === 'quot') return '"'

    const code = reference.toLowerCase().startsWith('#x')
      ? Number.parseInt(reference.slice(2), 16)
      : Number.parseInt(reference.slice(1), 10)
    return Number.isFinite(code) ? String.fromCodePoint(code) : match
  })
}
