import { createLocaleRegistry } from '@lite-wiki/core'
import assert from 'node:assert/strict'

const registry = createLocaleRegistry()
registry.register({
  id: '@lite-wiki/test.zh-CN',
  locale: 'zh-CN',
  messages: { hello: '你好' },
  namespace: 'test',
  pluginId: '@lite-wiki/test',
})
registry.register({
  id: '@lite-wiki/test.en-us',
  locale: 'en-us',
  messages: { hello: 'Hello' },
  namespace: 'test',
  pluginId: '@lite-wiki/test',
})
assert.equal(registry.getBundle('zh-CN', 'test')?.messages.hello, '你好')
assert.equal(registry.getBundle('en-us', 'test')?.messages.hello, 'Hello')
assert.throws(() => registry.getBundle('zh_CN', 'test'), RangeError)
assert.deepEqual(registry.listLocales(), ['en-US', 'zh-CN'])

assert.throws(
  () =>
    registry.register({
      id: '@lite-wiki/test.en-duplicate',
      locale: 'en-US',
      messages: {},
      namespace: 'test',
      pluginId: '@lite-wiki/test',
    }),
  /Locale bundle 已注册/,
)

const controller = new AbortController()
registry.register(
  {
    id: '@lite-wiki/test.temp',
    locale: 'zh-CN',
    messages: { hello: '临时' },
    namespace: 'temp',
    pluginId: '@lite-wiki/test',
  },
  { signal: controller.signal },
)
assert.equal(registry.getBundle('zh-CN', 'temp')?.messages.hello, '临时')
controller.abort()
assert.equal(registry.getBundle('zh-CN', 'temp'), undefined)

console.log('Kernel Locale Registry 注册、Intl.Locale 规范化、列表和重复检测测试通过。')
