import { expect, test } from 'vitest'
import { assertPreviewImportResolvers } from '../plugins/manifest.ts'
import {
  createPreviewResolverNameSet,
  createResolverResourceSpecifier,
  normalizeImportResolverAttributes,
  parseResolverResourceSpecifier
} from './imports.ts'

const documentPath = '系统首页/运行时说明'
const encodedPath = encodeURIComponent(documentPath)

test('注册的 resolver 改写 resolver 导入说明符并剥离属性', () => {
  const source =
    `import RuntimeNotes from '${documentPath}' with { resolver: 'documents' }\n` +
    `import Button from '$:/components/Button.tsx'\n` +
    `const load = () => import('${documentPath}', { with: { resolver: 'documents' } })`
  expect(normalizeImportResolverAttributes(source, createPreviewResolverNameSet(['documents']))).toBe(
    `import RuntimeNotes from 'litewiki-resolver:documents:${encodedPath}'\n` +
      `import Button from '$:/components/Button.tsx'\n` +
      `const load = () => import('litewiki-resolver:documents:${encodedPath}')`
  )
})

test('没有 resolver 属性的源码原样返回', () => {
  const source = `import Button from '$:/components/Button.tsx'\nimport data from 'data.json' with { type: 'json' }`
  expect(normalizeImportResolverAttributes(source, createPreviewResolverNameSet(['documents']))).toBe(source)
})

test('未注册的名称抛带翻译信息的错误，空注册表列出 none', () => {
  const emptyError = captureError(() =>
    normalizeImportResolverAttributes(
      `import X from 'X' with { resolver: 'documents' }`,
      createPreviewResolverNameSet([])
    )
  )
  expect(emptyError?.message).toBe('Unsupported resolver import attribute value: documents (available: none)')
  expect(emptyError).toMatchObject({
    origin: 'lite-wiki:resolver-import',
    translationKey: '@lite-wiki/workspace-ui:invalidResolverAttributeValue',
    values: { available: 'none', resolver: 'documents' }
  })

  const error = captureError(() =>
    normalizeImportResolverAttributes(
      `import X from 'X' with { resolver: 'foo' }`,
      createPreviewResolverNameSet(['documents'])
    )
  )
  expect(error?.message).toBe('Unsupported resolver import attribute value: foo (available: documents)')
  expect(error).toMatchObject({ values: { available: 'documents', resolver: 'foo' } })
})

test('内部说明符与路径往返解析，非法结构返回 null', () => {
  expect(parseResolverResourceSpecifier(createResolverResourceSpecifier('documents', documentPath))).toStrictEqual({
    name: 'documents',
    resourceId: documentPath
  })
  expect(parseResolverResourceSpecifier(createResolverResourceSpecifier('documents', 'a/b:c'))).toStrictEqual({
    name: 'documents',
    resourceId: 'a/b:c'
  })
  expect(parseResolverResourceSpecifier('litewiki-resolver:Documents:x')).toBe(null)
  expect(parseResolverResourceSpecifier('litewiki-resolver:documents')).toBe(null)
  expect(parseResolverResourceSpecifier('litewiki-resolver:documents:%E4%')).toBe(null)
  expect(parseResolverResourceSpecifier('$:/components/Button.tsx')).toBe(null)
})

test('resolver 名称校验拒绝非法名与重复名', () => {
  expect(() => assertPreviewImportResolvers(['Documents'])).toThrow(/Invalid preview import resolver name/)
  expect(() => assertPreviewImportResolvers(['a:b'])).toThrow(/Invalid preview import resolver name/)
  expect(() => assertPreviewImportResolvers(['documents', 'documents'])).toThrow(
    /Duplicate preview import resolver name/
  )
  expect(() => assertPreviewImportResolvers(['documents'])).not.toThrow()
  expect(() => assertPreviewImportResolvers([])).not.toThrow()
})

function captureError(action: () => unknown): (Error & Record<string, unknown>) | null {
  try {
    action()
  } catch (error) {
    return error as Error & Record<string, unknown>
  }
  return null
}
