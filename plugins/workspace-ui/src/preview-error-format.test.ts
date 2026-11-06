import { expect, test } from 'vitest'
import { formatPreviewError } from './preview-error-format.ts'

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
    translationKey: '@lite-wiki/workspace-ui:documentNotFound',
    values: { path: 'Missing' }
  })

  const details = formatPreviewError('# Hello', error, translate)

  expect(details.message).toBe('@lite-wiki/workspace-ui:documentNotFound(path=Missing)')
  expect(details.title).toBe('@lite-wiki/workspace-ui:compileFailed')
  expect(details.origin).toBe('lite-wiki:document-import')
})

test('其他插件的错误使用各自 namespace 的 translationKey', () => {
  const error = Object.assign(new Error('Unsupported resolver import attribute value: foo'), {
    origin: 'lite-wiki:resolver-import',
    translationKey: '@lite-wiki/workspace-ui:invalidResolverAttributeValue',
    values: { available: 'documents', resolver: 'foo' }
  })
  const cssError = Object.assign(new Error('Cross-file composes is not supported in live CSS modules.'), {
    translationKey: '@lite-wiki/css-modules:crossFileComposes'
  })

  expect(formatPreviewError('', error, translate).message).toBe(
    '@lite-wiki/workspace-ui:invalidResolverAttributeValue(available=documents,resolver=foo)'
  )
  expect(formatPreviewError('', cssError, translate).message).toBe('@lite-wiki/css-modules:crossFileComposes')
})

test('带标题和提示 key 的错误同时翻译 message、title 和 hint', () => {
  const error = Object.assign(new Error('JSX document must explicitly export a default component.'), {
    origin: 'lite-wiki:jsx-module',
    translationHintKey: '@lite-wiki/workspace-ui:jsxDefaultExportRequiredHint',
    translationKey: '@lite-wiki/workspace-ui:jsxDefaultExportRequiredMessage',
    translationTitleKey: '@lite-wiki/workspace-ui:jsxDefaultExportRequiredTitle'
  })

  const details = formatPreviewError('', error, translate)

  expect(details.message).toBe('@lite-wiki/workspace-ui:jsxDefaultExportRequiredMessage')
  expect(details.title).toBe('@lite-wiki/workspace-ui:jsxDefaultExportRequiredTitle')
  expect(details.hint).toBe('@lite-wiki/workspace-ui:jsxDefaultExportRequiredHint')
})

test('没有翻译信息的错误回退到自带的 reason 或 message', () => {
  const withReason = Object.assign(new Error('vendor failure'), { reason: 'vendor failure' })
  const plain = new Error('plain failure')

  expect(formatPreviewError('', withReason, translate).message).toBe('vendor failure')
  expect(formatPreviewError('', plain, translate).message).toBe('plain failure')
  expect(formatPreviewError('', plain, translate).title).toBe('@lite-wiki/workspace-ui:compileFailed')
})
