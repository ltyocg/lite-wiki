import { createWorkspaceNavigation } from '@lite-wiki/workspace-ui/api'
import assert from 'node:assert/strict'

const navigation = createWorkspaceNavigation()
assert.throws(() => navigation.openDocument('首页'), /not mounted/)
const opened: string[] = []
let saves = 0
const unbind = navigation.bind({
  openDocument(path) {
    opened.push(path)
    return true
  },
  save() {
    saves++
  },
})
assert.equal(navigation.openDocument('首页'), true)
navigation.save()
assert.deepEqual(opened, ['首页'])
assert.equal(saves, 1)
unbind()
assert.throws(() => navigation.save(), /not mounted/)
navigation.bind({
  openDocument: () => false, save() {
  },
})
navigation.dispose()
assert.throws(() => navigation.openDocument('首页'), /not mounted/)
console.log('Workspace UI 自定义 API 的绑定、调用和释放测试通过，无 Core 注册表。')
