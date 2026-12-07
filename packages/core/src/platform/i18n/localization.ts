import { isTextMimeType } from '@lite-wiki/runtime'
import i18n, { type Resource, type ResourceLanguage } from 'i18next'
import { applicationRuntimeContext } from '../../application/runtime.ts'
import type { StoreReader } from '../../resources.ts'
import { listStoreResourcesRaw } from '../../store-internal.ts'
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
const defaultLocaleOrder: readonly string[] = Object.freeze([defaultLocale])

/** 应用级共享 i18next 实例；插件经 ApplicationHost.localization 使用。 */
export const localization = i18n

let localizationInitialized = false
let activeLocaleOrder: readonly string[] = Object.freeze([])
let fallbackLocale = defaultLocale

/** 读取应用资源并初始化共享 localization；订阅随本轮应用信号中止。 */
export function initializeLocalization(signal: AbortSignal): typeof localization {
  signal.throwIfAborted()
  if (localizationInitialized) return localization
  const localeRegistry = new LocaleRegistry()
  const resources = readLocaleResources(applicationRuntimeContext.resourceStore, localeRegistry)
  const supportedLocales = localeRegistry.listLocales()
  const orderedLocales = orderLocales(defaultLocaleOrder, supportedLocales)
  activeLocaleOrder = Object.freeze([...orderedLocales])
  fallbackLocale = orderedLocales[0] ?? defaultLocale
  const initialLocale =
    selectInitialLocale(document.documentElement.lang, navigator.language, activeLocaleOrder) ?? fallbackLocale

  // 同步初始化：插件在 register 阶段就可能调用 t()，不能等异步加载。
  void localization
    .init({
      fallbackLng: activeLocaleOrder.length > 0 ? [...activeLocaleOrder] : fallbackLocale,
      initAsync: false,
      interpolation: {
        escapeValue: false
      },
      lng: initialLocale,
      ns: [...new Set(localeRegistry.listBundles().map((bundle) => bundle.namespace))],
      resources,
      supportedLngs: [...supportedLocales]
    })
    .catch((error: unknown) => {
      console.warn('LiteWiki localization failed to initialize:', error)
    })

  const documentLanguageListener = (language: string) => {
    // 回写 <html lang> 让 DOM 与 i18next 状态一致；observeDocumentLanguage 也以它为输入。
    const resolvedLocale = resolveActiveLocale(language)
    if (document.documentElement.lang !== resolvedLocale) {
      document.documentElement.lang = resolvedLocale
    }
  }
  localization.on('languageChanged', documentLanguageListener)

  document.documentElement.lang = initialLocale
  const observer = observeDocumentLanguage()
  signal.addEventListener(
    'abort',
    () => {
      observer.disconnect()
      localization.off('languageChanged', documentLanguageListener)
      localizationInitialized = false
    },
    { once: true }
  )

  localizationInitialized = true
  return localization
}

function observeDocumentLanguage(): MutationObserver {
  // 允许通过修改 <html lang> 驱动语言切换。回写规范化值会再次触发本 observer，
  // 但此时值已一致会自然终止；比较用解析后的 Locale，避免原始字符串的大小写差异造成循环。
  const documentElement = document.documentElement
  const observer = new MutationObserver(() => {
    const requestedLocale =
      resolveSupportedLocale(documentElement.lang, activeLocaleOrder, activeLocaleOrder) ??
      resolveSupportedLocale(navigator.language, activeLocaleOrder, activeLocaleOrder) ??
      fallbackLocale
    const currentLocale = resolveActiveLocale(localization.resolvedLanguage ?? localization.language)
    if (documentElement.lang !== requestedLocale) documentElement.lang = requestedLocale
    if (requestedLocale !== currentLocale) void localization.changeLanguage(requestedLocale)
  })
  observer.observe(documentElement, { attributeFilter: ['lang'], attributes: true })
  return observer
}

function resolveActiveLocale(language: string | null | undefined): string {
  return resolveSupportedLocale(language, activeLocaleOrder, activeLocaleOrder) ?? fallbackLocale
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
