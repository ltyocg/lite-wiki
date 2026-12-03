import { expect, test } from 'vitest'
import { LocaleRegistry, normalizeLocale, orderLocales, resolveSupportedLocale, selectInitialLocale } from './locale.ts'

test('Locale Registry 注册、Intl.Locale 规范化、排序和初始语言选择', () => {
  const registry = new LocaleRegistry()
  registry.register({
    locale: 'zh-cn',
    messages: { hello: '你好' },
    namespace: 'test'
  })
  expect(normalizeLocale('zh-cn')).toBe('zh-CN')
  expect(registry.getBundle('zh-CN', 'test')?.messages.hello).toBe('你好')
  expect(() => registry.getBundle('zh_CN', 'test')).toThrow(RangeError)
  expect(() => normalizeLocale('not a locale')).toThrow(RangeError)
  expect(registry.listLocales()).toStrictEqual(['zh-CN'])

  expect(orderLocales(['en', 'fr'], ['zh-CN', 'en'])).toStrictEqual(['en', 'zh-CN'])
  expect(resolveSupportedLocale('en-US', ['en', 'zh-CN'])).toBe('en')
  expect(resolveSupportedLocale('zh', ['en', 'zh-CN'])).toBe('zh-CN')
  expect(resolveSupportedLocale('fr-FR', ['en-US', 'zh-CN'])).toBe(null)
  expect(selectInitialLocale('en-US', 'zh-CN', ['zh-CN', 'en'])).toBe('en')
  expect(selectInitialLocale('not a locale', 'en-US', ['zh-CN', 'en'])).toBe('en')
  expect(selectInitialLocale('fr-FR', 'de-DE', ['zh-CN', 'en'])).toBe('zh-CN')

  expect(() =>
    registry.register({
      locale: 'zh-CN',
      messages: {},
      namespace: 'test'
    })
  ).toThrow(/Locale bundle already registered/)

  const controller = new AbortController()
  registry.register(
    {
      locale: 'zh-CN',
      messages: { hello: '临时' },
      namespace: 'temp'
    },
    { signal: controller.signal }
  )
  expect(registry.getBundle('zh-CN', 'temp')?.messages.hello).toBe('临时')
  controller.abort()
  expect(registry.getBundle('zh-CN', 'temp')).toBe(undefined)
})

test('Locale 排序规范化并去重，保留首选顺序并追加排序后的其余选项', () => {
  const preferred = ['zh-cn', 'en', 'zh-CN']
  const available = ['en', 'zh-CN', 'es', 'de', 'DE']
  expect(orderLocales(preferred, available)).toStrictEqual(['zh-CN', 'en', 'de', 'es'])
})
