import type { Disposable } from '../plugin-types.ts'
import type { LocaleBundle, LocaleId, LocaleNamespace, LocaleRegistry } from './locale-types.ts'

export function createLocaleRegistry(): LocaleRegistry {
  const bundles = new Map<string, LocaleBundle>()

  return {
    getBundle(locale, namespace) {
      return bundles.get(bundleKey(normalizeLocale(locale), namespace))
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
