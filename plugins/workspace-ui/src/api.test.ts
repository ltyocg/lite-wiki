import { expect, test } from 'vitest'
import { createWorkspaceNavigation } from './api.ts'

test('Workspace UI 自定义 API 的绑定、调用和释放，无 Core 注册表', () => {
  const navigation = createWorkspaceNavigation()
  expect(() => navigation.openDocument('首页')).toThrow(/not mounted/)
  const opened: string[] = []
  let saves = 0
  const unbind = navigation.bind({
    openDocument(path) {
      opened.push(path)
      return true
    },
    save() {
      saves++
    }
  })
  expect(navigation.openDocument('首页')).toBe(true)
  navigation.save()
  expect(opened).toStrictEqual(['首页'])
  expect(saves).toBe(1)
  unbind()
  expect(() => navigation.save()).toThrow(/not mounted/)
  navigation.bind({
    openDocument: () => false,
    save() {
    }
  })
  navigation.dispose()
  expect(() => navigation.openDocument('首页')).toThrow(/not mounted/)
})
