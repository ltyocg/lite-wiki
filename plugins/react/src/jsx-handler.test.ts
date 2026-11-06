import '../../../packages/core/src/platform/compiler.ts'
import { expect, test } from 'vitest'
import { compile } from './jsx-handler.ts'

const options = { path: 'Button.tsx', title: 'Button' }

test('JSX handler 要求实体显式 default export，错误文案归属 react 插件', () => {
  expect(() =>
    compile('const Button = () => <button />', { ...options, contentType: 'text/tsx', purpose: 'entity' })
  ).toThrowError(expect.objectContaining({ translationKey: '@lite-wiki/react:jsxDefaultExportRequiredMessage' }))
  expect(() =>
    compile('export const helper = 1\nexport default function Button() { return <button /> }', {
      ...options,
      contentType: 'text/tsx',
      purpose: 'entity'
    })
  ).toThrowError(expect.objectContaining({ translationKey: '@lite-wiki/react:jsxNamedExportUnsupportedMessage' }))
})

test('JSX handler 按 contentType 分派 TypeScript 转译', () => {
  const source = 'export default function Button({ label }: { label: string }) { return <button>{label}</button> }'
  expect(compile(source, { ...options, contentType: 'text/tsx', purpose: 'entity' })).toMatch(/react\/jsx-runtime/)
  expect(
    compile('export default function Button() { return <button /> }', {
      ...options,
      contentType: 'text/jsx',
      purpose: 'entity'
    })
  ).toMatch(/react\/jsx-runtime/)
})

test('JSX handler 的 preview 用途跳过实体 default export 校验', () => {
  expect(
    compile('export default { props: { label: \'示例\' } }', {
      ...options,
      contentType: 'text/tsx',
      purpose: 'preview'
    })
  ).toMatch(/props/)
})
