import { isTextMimeType } from '@lite-wiki/runtime'
import i18next, { type Resource, type ResourceLanguage } from 'i18next'
import type { StoreReader } from '../../kernel/resources.ts'
import { listStoreResourcesRaw } from '../../kernel/store-internal.ts'
import type { Localization, Translate } from '../../localization.ts'
import {
  type LocaleBundle,
  type LocaleMessages,
  LocaleRegistry,
  normalizeLocale,
  orderLocales,
  resolveSupportedLocale,
  selectInitialLocale
} from './locale.ts'

const defaultLocale = 'zh-CN'
export function initializeLocalization({
  resourceStore,
  document,
  language,
  signal
}: {
  resourceStore: StoreReader
  document: Document
  language: string | undefined
  signal: AbortSignal
}): Localization {
  signal.throwIfAborted()
  const instance = i18next.createInstance()
  const registry = new LocaleRegistry()
  const resources = readLocaleResources(resourceStore, registry)
  const supportedLocales = registry.listLocales()
  const locales = orderLocales([defaultLocale], supportedLocales)
  const fallback = locales[0] ?? defaultLocale
  const element = document.documentElement
  const initial = selectInitialLocale(element.lang, language, locales) ?? fallback
  const normalize = (value: string | undefined) => resolveSupportedLocale(value, locales, locales) ?? fallback
  const currentLanguage = () => normalize(instance.resolvedLanguage ?? instance.language ?? initial)

  // 同步加载应用携带的语言包；启动准备和激活无需等待异步资源。
  void instance
    .init({
      fallbackLng: locales.length ? locales : fallback,
      initAsync: false,
      interpolation: { escapeValue: false },
      lng: initial,
      ns: [...new Set(registry.listBundles().map(({ namespace }) => namespace))],
      resources,
      supportedLngs: [...supportedLocales]
    })
    .catch((error: unknown) => console.warn('LiteWiki localization failed to initialize:', error))

  const setLanguage = async (next: string) => {
    signal.throwIfAborted()
    await instance.changeLanguage(normalize(next))
  }
  const syncLanguage = (next: string) => {
    const locale = normalize(next)
    if (element.lang !== locale) element.lang = locale
  }
  instance.on('languageChanged', syncLanguage)
  syncLanguage(initial)
  const Observer = document.defaultView?.MutationObserver ?? MutationObserver
  const observer = new Observer(() => {
    const requested = selectInitialLocale(element.lang, language, locales) ?? fallback
    syncLanguage(requested)
    if (requested !== currentLanguage()) void setLanguage(requested)
  })
  observer.observe(element, { attributeFilter: ['lang'], attributes: true })

  const subscriptions = new Set<() => void>()
  signal.addEventListener(
    'abort',
    () => {
      observer.disconnect()
      instance.off('languageChanged', syncLanguage)
      for (const remove of subscriptions) remove()
    },
    { once: true }
  )

  const translate =
    (ns?: string, lng?: string): Translate =>
    (key, values) =>
      instance.t(key, {
        ns,
        lng,
        replace: values,
        count: typeof values?.count === 'number' ? values.count : undefined,
        defaultValue: typeof values?.defaultValue === 'string' ? values.defaultValue : undefined
      })
  const localization: Localization = {
    get language() {
      return currentLanguage()
    },
    t: translate(),
    changeLanguage: setLanguage,
    forNamespace: translate,
    subscribe(listener, { signal: listenerSignal } = {}) {
      if (signal.aborted || listenerSignal?.aborted) return () => {}
      const notify = () => listener()
      const remove = () => {
        if (!subscriptions.delete(remove)) return
        instance.off('languageChanged', notify)
        listenerSignal?.removeEventListener('abort', remove)
      }
      subscriptions.add(remove)
      instance.on('languageChanged', notify)
      listenerSignal?.addEventListener('abort', remove, { once: true })
      return remove
    }
  }
  return Object.freeze(localization)
}

function readLocaleResources(resourceStore: StoreReader, localeRegistry: LocaleRegistry): Resource {
  const resources: Resource = {}
  const bundles: LocaleBundle[] = []
  const bundleKeys = new Set<string>()
  const records = [
    ...listStoreResourcesRaw(resourceStore, { prefix: '$:/core/locales/' }),
    ...listStoreResourcesRaw(resourceStore, { prefix: '$:/plugins/' })
  ]
  for (const record of records) {
    const localeResource = parseLocaleResourceId(record.id)
    if (!localeResource || !isTextMimeType(record.content.mimeType)) continue
    const messages = parseLocaleMessages(record.id, record.content.data)
    if (!messages) continue

    const locale = localeResource.locale
    const namespace = localeResource.namespace
    const bundleKey = `${locale}/${namespace}`
    if (bundleKeys.has(bundleKey)) {
      throw new Error(`Duplicate application Locale bundle: ${bundleKey}`)
    }
    bundleKeys.add(bundleKey)
    bundles.push({ locale, messages, namespace })
  }

  // 应用资源里的语言包跟随应用生命周期，不绑定任何插件 signal。
  for (const bundle of bundles) localeRegistry.register(bundle)

  for (const bundle of localeRegistry.listBundles()) {
    const languageResources = (resources[bundle.locale] ??= {}) as Record<string, ResourceLanguage>
    languageResources[bundle.namespace] = bundle.messages as ResourceLanguage
  }

  return resources
}

function parseLocaleResourceId(resourceId: string): { locale: string; namespace: string } | null {
  const prefix = '$:/plugins/'
  const marker = '/locales/'
  // 插件 ID 或资源路径可能包含同名目录，所以取最后一个 /locales/。
  const markerIndex = resourceId.lastIndexOf(marker)
  if (markerIndex === -1) return null
  const owner = resourceId.slice(0, markerIndex)
  const namespace = owner === '$:/core' ? '@lite-wiki/core' : owner.startsWith(prefix) ? owner.slice(prefix.length) : ''
  if (!namespace) return null
  const localeName = resourceId.slice(markerIndex + marker.length).match(/^([^/]+)\.json$/i)?.[1]
  if (!localeName) return null

  return {
    locale: normalizeLocale(localeName),
    namespace
  }
}

function parseLocaleMessages(componentPath: string, source: string): LocaleMessages | null {
  try {
    const value = JSON.parse(source) as unknown
    if (!isRecord(value)) return null
    return (isRecord(value.translation) ? value.translation : value) as LocaleMessages
  } catch (error) {
    console.warn(`Failed to parse locale resource ${componentPath}, skipped.`, error)
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
