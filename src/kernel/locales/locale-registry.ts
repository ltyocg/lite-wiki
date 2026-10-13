import type {Disposable} from '../plugin-types.ts'
import type {LocaleBundle, LocaleChange, LocaleId, LocaleNamespace, LocaleRegistry} from './locale-types.ts'

export type LocaleRegistryOptions = {
  defaultLocale: LocaleId
}

export function createLocaleRegistry(options: LocaleRegistryOptions): LocaleRegistry {
  const bundles = new Map<string, LocaleBundle>()
  const listeners = new Set<(change: LocaleChange) => void>()
  let currentLocale = normalizeLocale(options.defaultLocale)

  return {
    getBundle(locale, namespace) {
      return bundles.get(bundleKey(normalizeLocale(locale), namespace))
    },
    getLocale() {
      return currentLocale
    },
    listBundles() {
      return [...bundles.values()]
    },
    listLocales() {
      return [...new Set([...bundles.values()].map((bundle) => bundle.locale))].sort()
    },
    register(bundle) {
      const normalizedBundle = {
        ...bundle,
        locale: normalizeLocale(bundle.locale),
        namespace: bundle.namespace.trim(),
      }
      if (!normalizedBundle.id.trim()) throw new Error('Locale bundle ID 不能为空。')
      if (!normalizedBundle.pluginId.trim()) throw new Error('Locale bundle pluginId 不能为空。')
      if (!normalizedBundle.namespace) throw new Error('Locale bundle namespace 不能为空。')

      const key = bundleKey(normalizedBundle.locale, normalizedBundle.namespace)
      if (bundles.has(key)) {
        throw new Error(`Locale bundle 已注册：${normalizedBundle.locale}/${normalizedBundle.namespace}`)
      }
      bundles.set(key, normalizedBundle)

      return createDisposable(() => {
        if (bundles.get(key) !== normalizedBundle) return
        bundles.delete(key)
      })
    },
    setLocale(locale) {
      const nextLocale = normalizeLocale(locale)
      if (!nextLocale || nextLocale === currentLocale) return
      const previousLocale = currentLocale
      currentLocale = nextLocale
      const change = { locale: currentLocale, previousLocale } satisfies LocaleChange
      for (const listener of listeners) listener(change)
    },
    subscribe(listener) {
      listeners.add(listener)
      return createDisposable(() => listeners.delete(listener))
    },
  }
}

function bundleKey(locale: LocaleId, namespace: LocaleNamespace): string {
  return `${locale}/${namespace}`
}

function normalizeLocale(locale: LocaleId): LocaleId {
  return locale.trim().replace('_', '-')
}

function createDisposable(dispose: () => void): Disposable {
  let disposed = false
  return {
    dispose() {
      if (disposed) return
      disposed = true
      dispose()
    },
  }
}
