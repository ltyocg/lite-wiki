// @vitest-environment jsdom

import { expect, test, vi } from 'vitest'
import { ResourceStore } from '../../kernel/resources.ts'
import { initializeLocalization } from './localization.ts'

test('本地化支持命名空间、计数插值、lang 同步和两级退订', async () => {
  const locale = (owner: string, language: string, messages: Record<string, string>) => ({
    id: `${owner}/locales/${language}.json`,
    content: { mimeType: 'application/json', data: JSON.stringify(messages) }
  })
  const store = ResourceStore.fromSnapshot([
    locale('$:/core', 'en', {
      greeting: 'Hello {{name}}',
      items_one: '{{count}} item',
      items_other: '{{count}} items'
    }),
    locale('$:/core', 'zh-CN', { greeting: '你好 {{name}}' }),
    locale('$:/plugins/test-plugin', 'en', { greeting: 'Plugin {{name}}' })
  ])
  const mount = new AbortController()
  const subscriber = new AbortController()
  document.documentElement.lang = 'en'
  const localization = initializeLocalization({ resourceStore: store, document, language: 'en', signal: mount.signal })
  const core = localization.forNamespace('@lite-wiki/core')
  const fixed = localization.forNamespace('@lite-wiki/core', 'en')
  const onLanguage = vi.fn()
  const onMount = vi.fn()
  const onStop = vi.fn()
  const unsubscribe = localization.subscribe(onLanguage)
  localization.subscribe(onMount, { signal: subscriber.signal })
  localization.subscribe(onStop)
  try {
    expect(localization.language).toBe('en')
    expect(localization.t('@lite-wiki/core:items', { count: 1 })).toBe('1 item')
    expect(core('items', { count: 3 })).toBe('3 items')
    expect(core('test-plugin:greeting', { name: 'DOM' })).toBe('Plugin DOM')
    expect(core('missing', { defaultValue: 'fallback' })).toBe('fallback')
    await localization.changeLanguage('zh-cn')
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(core('greeting', { name: '世界' })).toBe('你好 世界')
    expect(fixed('greeting', { name: 'DOM' })).toBe('Hello DOM')
    expect(onLanguage).toHaveBeenCalledTimes(1)
    expect(onMount).toHaveBeenCalledTimes(1)

    unsubscribe()
    subscriber.abort()
    document.documentElement.lang = 'en-US'
    await vi.waitFor(() => expect(localization.language).toBe('en'))
    expect(document.documentElement.lang).toBe('en')
    expect(onLanguage).toHaveBeenCalledTimes(1)
    expect(onMount).toHaveBeenCalledTimes(1)
    expect(onStop).toHaveBeenCalledTimes(2)

    mount.abort()
    document.documentElement.lang = 'zh-CN'
    await expect(localization.changeLanguage('zh-CN')).rejects.toMatchObject({ name: 'AbortError' })
    expect(localization.language).toBe('en')
    expect(onStop).toHaveBeenCalledTimes(2)
  } finally {
    mount.abort()
    subscriber.abort()
    document.documentElement.removeAttribute('lang')
  }
})
