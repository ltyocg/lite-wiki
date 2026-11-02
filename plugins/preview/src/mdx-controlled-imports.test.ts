import { expect, test } from 'vitest'
import { formatMdxError } from './mdx-controlled-imports.ts'

/** 把 key 和排序后的插值参数编码成可断言的确定性字符串。 */
const translate = (key: string, options?: Record<string, unknown>): string => {
  if (!options) return key
  const entries = Object.entries(options).sort(([left], [right]) => left.localeCompare(right))
  return `${key}(${entries.map(([name, value]) => `${name}=${String(value)}`).join(',')})`
}

test('错误自带的 translationKey 直接翻译并透传插值 values', () => {
  const error = Object.assign(new Error('Document not found for import: Missing'), {
    origin: 'lite-wiki:document-import',
    reason: 'Document not found for import: Missing',
    translationKey: '@lite-wiki/preview:documentNotFound',
    values: { path: 'Missing' }
  })

  const details = formatMdxError('# Hello', error, translate)

  expect(details.message).toBe('@lite-wiki/preview:documentNotFound(path=Missing)')
  expect(details.title).toBe('@lite-wiki/preview:mdxCompileFailed')
  expect(details.origin).toBe('lite-wiki:document-import')
})

test('其他插件的错误使用各自 namespace 的 translationKey', () => {
  const error = Object.assign(new Error('Unsupported bundle import attribute value: foo'), {
    origin: 'lite-wiki:bundle-import',
    translationKey: '@lite-wiki/wiki-domain:invalidBundleAttributeValue',
    values: { available: 'components, documents', bundle: 'foo' }
  })
  const cssError = Object.assign(new Error('Cross-file composes is not supported in live CSS modules.'), {
    translationKey: '@lite-wiki/css-modules:crossFileComposes'
  })

  expect(formatMdxError('', error, translate).message).toBe(
    '@lite-wiki/wiki-domain:invalidBundleAttributeValue(available=components, documents,bundle=foo)'
  )
  expect(formatMdxError('', cssError, translate).message).toBe('@lite-wiki/css-modules:crossFileComposes')
})

test('带标题和提示 key 的错误同时翻译 message、title 和 hint', () => {
  const error = Object.assign(new Error('JSX document must explicitly export a default component.'), {
    origin: 'lite-wiki:jsx-module',
    translationHintKey: '@lite-wiki/preview:jsxDefaultExportRequiredHint',
    translationKey: '@lite-wiki/preview:jsxDefaultExportRequiredMessage',
    translationTitleKey: '@lite-wiki/preview:jsxDefaultExportRequiredTitle'
  })

  const details = formatMdxError('', error, translate)

  expect(details.message).toBe('@lite-wiki/preview:jsxDefaultExportRequiredMessage')
  expect(details.title).toBe('@lite-wiki/preview:jsxDefaultExportRequiredTitle')
  expect(details.hint).toBe('@lite-wiki/preview:jsxDefaultExportRequiredHint')
})

test('没有翻译信息的错误回退到自带的 reason 或 message', () => {
  const withReason = Object.assign(new Error('vendor failure'), { reason: 'vendor failure' })
  const plain = new Error('plain failure')

  expect(formatMdxError('', withReason, translate).message).toBe('vendor failure')
  expect(formatMdxError('', plain, translate).message).toBe('plain failure')
  expect(formatMdxError('', plain, translate).title).toBe('@lite-wiki/preview:mdxCompileFailed')
})
