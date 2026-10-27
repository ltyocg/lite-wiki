import {
  LocaleRegistry,
  localeRegistry,
  normalizeLocale,
  normalizeLocaleOrder,
  orderLocales,
  registerLocaleBundle,
  resolveSupportedLocale,
  selectInitialLocale,
  setLocaleOrder,
} from '@lite-wiki/core'
import assert from 'node:assert/strict'

const registry = new LocaleRegistry()
registry.register({
  locale: 'zh-cn',
  messages: { hello: '你好' },
  namespace: 'test',
})
assert.equal(normalizeLocale('zh-cn'), 'zh-CN')
assert.equal(registry.getBundle('zh-CN', 'test')?.messages.hello, '你好')
assert.throws(() => registry.getBundle('zh_CN', 'test'), RangeError)
assert.throws(() => normalizeLocale('not a locale'), RangeError)
assert.deepEqual(registry.listLocales(), ['zh-CN'])

assert.deepEqual(normalizeLocaleOrder(['zh-cn', 'en', 'zh-CN']), ['zh-CN', 'en'])
assert.deepEqual(orderLocales(['en', 'fr'], ['zh-CN', 'en']), ['en', 'zh-CN'])
assert.equal(resolveSupportedLocale('en-US', ['en', 'zh-CN']), 'en')
assert.equal(resolveSupportedLocale('zh', ['en', 'zh-CN']), 'zh-CN')
assert.equal(resolveSupportedLocale('fr-FR', ['en-US', 'zh-CN']), null)
assert.equal(selectInitialLocale('en-US', 'zh-CN', ['zh-CN', 'en']), 'en')
assert.equal(selectInitialLocale('not a locale', 'en-US', ['zh-CN', 'en']), 'en')
assert.equal(selectInitialLocale('fr-FR', 'de-DE', ['zh-CN', 'en']), 'zh-CN')
assert.deepEqual(setLocaleOrder(['en-us', 'zh-cn', 'en-US']), ['en-US', 'zh-CN'])
assert.throws(() => setLocaleOrder(['zh_CN']), RangeError)

const runtimeController = new AbortController()
registerLocaleBundle(
  {
    locale: 'fr-FR',
    messages: { hello: 'Bonjour' },
    namespace: 'runtime',
  },
  { signal: runtimeController.signal },
)
assert.equal(localeRegistry.getBundle('fr-FR', 'runtime')?.messages.hello, 'Bonjour')
runtimeController.abort()
assert.equal(localeRegistry.getBundle('fr-FR', 'runtime'), undefined)

assert.throws(
  () =>
    registry.register({
      locale: 'zh-CN',
      messages: {},
      namespace: 'test',
    }),
  /Locale bundle already registered/,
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

console.log('Platform Locale Registry 注册、Intl.Locale 规范化、排序和初始语言选择测试通过。')
