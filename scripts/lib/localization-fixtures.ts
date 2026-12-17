import type { ApplicationHost, Localization, Translate } from '@lite-wiki/core'

/** 插件单测只依赖公开宿主契约；真实语言包、插值和 DOM 同步在平台测试中验证。 */
export function fixtureLocalization(messages: Readonly<Record<string, Readonly<Record<string, string>>>> = {}) {
  let language = 'en'
  const listeners = new Set<() => void>()
  const translator =
    (namespace?: string, fixedLanguage?: string): Translate =>
    (key, values) =>
      messages[fixedLanguage ?? language]?.[namespace && !key.includes(':') ? `${namespace}:${key}` : key] ??
      String(values?.defaultValue ?? key)
  const localization = {
    get language() {
      return language
    },
    t: translator(),
    forNamespace: translator,
    async changeLanguage(next: string) {
      if (language === next) return
      language = next
      for (const listener of listeners) listener()
    },
    subscribe(listener, { signal } = {}) {
      if (signal?.aborted) return () => {}
      listeners.add(listener)
      const unsubscribe = () => {
        listeners.delete(listener)
        signal?.removeEventListener('abort', unsubscribe)
      }
      signal?.addEventListener('abort', unsubscribe, { once: true })
      return unsubscribe
    },
    listenerCount: () => listeners.size
  } satisfies Localization & { listenerCount(): number }
  return localization
}

export function fixtureApplicationHost(
  options: Pick<ApplicationHost, 'document' | 'resourceStore' | 'localization'>
): ApplicationHost {
  return {
    ...options,
    listEnabledPlugins: () => [],
    moduleLoader: {
      createScope() {
        throw new Error('Unexpected test module request')
      }
    },
    async saveHtml() {},
    onReady() {}
  }
}
