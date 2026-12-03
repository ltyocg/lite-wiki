import { collectModuleRequests } from '@lite-wiki/runtime'
import { expect, test } from 'vitest'
import { normalizeModuleAttributesForCompiler, restoreModuleAttributesAfterCompiler } from './imports.ts'

const source = [
  `import value from '系统首页/运行时说明' with { resolver: 'documents' }`,
  `import sheet from './theme.css' with { type: 'css' }`,
  `export const load = () => import('draft', { with: { resolver: 'documents' } })`,
  `export const read = () => import('./note.txt', { with: { type: 'text' } })`
].join('\n')

test('handler 只看到模块说明符，命名选择器和标准导入属性随后恢复', () => {
  const encoded = normalizeModuleAttributesForCompiler(source)
  expect(encoded).not.toContain('with')
  const requests = (text: string) =>
    collectModuleRequests(text).map(({ kind, specifier, attributes }) => ({ kind, specifier, attributes }))
  expect(requests(restoreModuleAttributesAfterCompiler(encoded))).toStrictEqual(requests(source))
})
