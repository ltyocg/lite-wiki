import { expect, test } from 'vitest'
import { resolveComponentDependencyPath, resolveLocalCssModuleFilePath } from './component-imports.ts'

test('组件依赖路径与 CSS Module 文件路径解析', () => {
  expect(resolveComponentDependencyPath('../shared/Button.tsx', 'forms/Panel.tsx' as never)).toBe('shared/Button.tsx')
  expect(resolveLocalCssModuleFilePath('./Panel.module.css', 'forms/Panel.tsx' as never)).toBe('forms/Panel.module.css')
})
