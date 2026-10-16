import assert from 'node:assert/strict'
import { LocaleRegistry, normalizeLocale } from '../packages/core/src/platform/localization/locale-registry.ts'
import {
  detectInitialLanguage,
  resolveSupportedLanguage,
} from '../packages/core/src/platform/localization/locale-resolution.ts'

const registry = new LocaleRegistry()
registry.register({
  locale: 'zh-CN',
  messages: { hello: '你好' },
  namespace: 'test',
})
registry.register({
  locale: 'en-us',
  messages: { hello: 'Hello' },
  namespace: 'test',
})
assert.equal(registry.getBundle('zh-CN', 'test')?.messages.hello, '你好')
assert.equal(registry.getBundle('en-us', 'test')?.messages.hello, 'Hello')
assert.throws(() => registry.getBundle('zh_CN', 'test'), RangeError)
assert.deepEqual(registry.listLocales(), ['en-US', 'zh-CN'])
assert.equal(normalizeLocale('en-us'), 'en-US')
assert.equal(resolveSupportedLanguage('fr-FR', ['en-US', 'zh-CN']), null)
assert.equal(detectInitialLanguage(['fr-FR', 'en-US'], ['en-US', 'zh-CN'], 'zh-CN'), 'en-US')
assert.equal(detectInitialLanguage(['fr-FR'], ['en-US', 'zh-CN'], 'zh-CN'), 'zh-CN')

assert.throws(
  () =>
    registry.register({
      locale: 'en-US',
      messages: {},
      namespace: 'test',
    }),
  /Locale bundle 已注册/,
)

const controller = new AbortController()
registry.register(
  {
    locale: 'zh-CN',
    messages: { hello: '临时' },
    namespace: 'temp',
  },
  { signal: controller.signal },
)
assert.equal(registry.getBundle('zh-CN', 'temp')?.messages.hello, '临时')
controller.abort()
assert.equal(registry.getBundle('zh-CN', 'temp'), undefined)

console.log('Platform Locale Registry 注册、Intl.Locale 规范化、列表和重复检测测试通过。')
