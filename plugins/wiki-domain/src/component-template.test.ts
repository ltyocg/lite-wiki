import { expect, test } from 'vitest'
import { createInitialComponentSource } from './component-template.ts'

test('按标题生成默认导出的组件模板', () => {
  expect(createInitialComponentSource(' UserComponent ')).toBe(`export default function UserComponent() {
  return (
    <div />
  )
}`)
})

test.each(['123 button', '新建组件', 'default'])('拒绝无法生成组件函数名的标题：%s', (title) => {
  expect(() => createInitialComponentSource(title)).toThrow(/valid function name/)
})
