import assert from 'node:assert/strict'
import { createLocaleRegistry } from '../src/kernel/index.ts'

const registry = createLocaleRegistry()
registry.register({
  id: '@lite-wiki/test.zh-CN',
  locale: 'zh-CN',
  messages: { hello: '你好' },
  namespace: 'test',
  pluginId: '@lite-wiki/test',
})
registry.register({
  id: '@lite-wiki/test.en',
  locale: 'en',
  messages: { hello: 'Hello' },
  namespace: 'test',
  pluginId: '@lite-wiki/test',
})
assert.equal(registry.getBundle('zh_CN', 'test')?.messages.hello, '你好')
assert.deepEqual(registry.listLocales(), ['en', 'zh-CN'])

assert.throws(
  () =>
    registry.register({
      id: '@lite-wiki/test.en-duplicate',
      locale: 'en',
      messages: {},
      namespace: 'test',
      pluginId: '@lite-wiki/test',
    }),
  /Locale bundle 已注册/,
)

console.log('Kernel Locale Registry 注册、规范化、列表和重复检测测试通过。')
