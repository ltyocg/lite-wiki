import { expect, test } from 'vitest'
import { serializePreviewDiagnostic } from './compiler.ts'

test('预览诊断保留错误与翻译信息，过滤空字段和不支持的插值', () => {
  const error = Object.assign(new Error('编译失败'), {
    line: 3,
    column: 5,
    origin: 'Button.tsx',
    hint: '',
    title: '错误',
    translationKey: '@lite-wiki/workspace-ui:test',
    values: { path: 'Button.tsx', count: 2, ignored: {} }
  })
  expect(serializePreviewDiagnostic(error)).toEqual({
    message: '编译失败',
    line: 3,
    column: 5,
    origin: 'Button.tsx',
    title: '错误',
    translationKey: '@lite-wiki/workspace-ui:test',
    values: { path: 'Button.tsx', count: 2 }
  })
  expect(serializePreviewDiagnostic({ message: '错误', line: 0, hint: '', values: { ignored: {} } })).toEqual({
    message: '错误'
  })
  expect(serializePreviewDiagnostic('失败')).toEqual({ message: '失败' })
})
