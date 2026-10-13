import assert from 'node:assert/strict'
import {createLocaleRegistry} from '../src/kernel/index.ts'

const registry = createLocaleRegistry({ defaultLocale: 'zh-CN' })
const changes: string[] = []
registry.register({
  id: 'lite-wiki.test.zh-CN',
  locale: 'zh-CN',
  messages: { hello: '你好' },
  namespace: 'test',
  pluginId: 'lite-wiki.test',
})
registry.register({
  id: 'lite-wiki.test.en',
  locale: 'en',
  messages: { hello: 'Hello' },
  namespace: 'test',
  pluginId: 'lite-wiki.test',
})
registry.subscribe(({ locale, previousLocale }) => changes.push(`${previousLocale}->${locale}`))

assert.equal(registry.getBundle('zh_CN', 'test')?.messages.hello, '你好')
registry.setLocale('en')
assert.equal(registry.getLocale(), 'en')
assert.deepEqual(changes, ['zh-CN->en'])

assert.throws(
  () =>
    registry.register({
      id: 'lite-wiki.test.en-duplicate',
      locale: 'en',
      messages: {},
      namespace: 'test',
      pluginId: 'lite-wiki.test',
    }),
  /Locale bundle 已注册/,
)

console.log('Kernel Locale Registry 注册、切换、订阅和重复检测测试通过。')
