import { isTextMimeType } from '@lite-wiki/runtime'
import i18n, { type Resource, type ResourceLanguage } from 'i18next'
import type { StoreReader } from './resources.ts'
import { applicationRuntimeContext } from './runtime.ts'

/** Locale 消息树；Core 不限制具体消息结构。 */
export type LocaleMessages = Readonly<Record<string, unknown>>

/** 使用浏览器 Intl 实现 BCP 47 的解析和规范化。 */
export function normalizeLocale(locale: string): string {
  const value = locale.trim()
  if (!value) throw new RangeError('Locale cannot be empty.')
  return new Intl.Locale(value).toString()
}

/** 规范化并去重 Locale 列表，同时保留首次出现的顺序。 */
export function normalizeLocaleOrder(locales: readonly string[]): readonly string[] {
  const normalized: string[] = []
  const seen = new Set<string>()
  for (const locale of locales) {
    const normalizedLocale = normalizeLocale(locale)
    if (seen.has(normalizedLocale)) continue
    seen.add(normalizedLocale)
    normalized.push(normalizedLocale)
  }
  return normalized
}

/** 按显式顺序排列可用 Locale；未显式指定的 Locale 按规范化字符串排序追加。 */
export function orderLocales(
  preferredLocales: readonly string[],
  availableLocales: readonly string[]
): readonly string[] {
  const normalizedPreferred = normalizeLocaleOrder(preferredLocales)
  const normalizedAvailable = normalizeLocaleOrder(availableLocales).toSorted((left, right) =>
    left.localeCompare(right)
  )
  const available = new Set(normalizedAvailable)
  const ordered = normalizedPreferred.filter((locale) => available.has(locale))
  const orderedSet = new Set(ordered)
  return [...ordered, ...normalizedAvailable.filter((locale) => !orderedSet.has(locale))]
}

/** 一个插件在一个 Locale 和命名空间下提供的消息包。 */
export interface LocaleBundle {
  /** 规范化后的 BCP 47 Locale。 */
  locale: string
  /** 当前命名空间的消息内容。 */
  messages: LocaleMessages
  /** 用于区分同一 Locale 下不同领域消息的命名空间。 */
  namespace: string
}

/** Locale bundle 的注册和查询目录。 */
export class LocaleRegistry {
  #bundles = new Map<string, LocaleBundle>()

  /** 按规范化 Locale 和命名空间获取消息包。 */
  getBundle(locale: string, namespace: string): LocaleBundle | undefined {
    return this.#bundles.get(this.#bundleKey(normalizeLocale(locale), namespace))
  }

  /** 返回当前已注册消息包的快照。 */
  listBundles(): readonly LocaleBundle[] {
    return [...this.#bundles.values()]
  }

  /** 返回当前所有 Locale，并按字符串排序。 */
  listLocales(): readonly string[] {
    return [...new Set([...this.#bundles.values()].map((bundle) => bundle.locale))].toSorted((left, right) =>
      left.localeCompare(right)
    )
  }

  /** 注册 bundle；signal 终止时自动移除该 bundle。 */
  register(bundle: LocaleBundle, options?: { signal?: AbortSignal }): void {
    options?.signal?.throwIfAborted()
    if (!bundle.namespace) throw new Error('Locale bundle namespace cannot be empty.')

    const normalizedBundle = {
      ...bundle,
      locale: normalizeLocale(bundle.locale)
    }
    const key = this.#bundleKey(normalizedBundle.locale, normalizedBundle.namespace)
    if (this.#bundles.has(key)) {
      throw new Error(`Locale bundle already registered: ${normalizedBundle.locale}/${normalizedBundle.namespace}`)
    }
    this.#bundles.set(key, normalizedBundle)

    options?.signal?.addEventListener(
      'abort',
      () => {
        if (this.#bundles.get(key) === normalizedBundle) this.#bundles.delete(key)
      },
      { once: true }
    )
  }

  /** 组合 Locale 和命名空间，形成 Registry 内部唯一键。 */
  #bundleKey(locale: string, namespace: string): string {
    return `${locale}/${namespace}`
  }
}

/** 将任意语言输入解析为一个已注册的 Locale。 */
export function resolveSupportedLocale(
  language: string | null | undefined,
  supportedLocales: readonly string[],
  preferredLocales: readonly string[] = supportedLocales
): string | null {
  if (!language?.trim()) return null

  let normalizedLanguage: string
  try {
    normalizedLanguage = normalizeLocale(language)
  } catch {
    return null
  }

  const normalizedSupportedLocales = normalizeLocaleOrder(supportedLocales)
  const exactMatch = normalizedSupportedLocales.find(
    (candidate) => candidate.toLowerCase() === normalizedLanguage.toLowerCase()
  )
  if (exactMatch) return exactMatch

  const baseLanguage = new Intl.Locale(normalizedLanguage).language
  const orderedLocales = orderLocales(preferredLocales, normalizedSupportedLocales)
  return orderedLocales.find((candidate) => new Intl.Locale(candidate).language === baseLanguage) ?? null
}

/** 根据 document.lang、navigator.language 和应用 Locale 顺序选择初始语言。 */
export function selectInitialLocale(
  documentLanguage: string | null | undefined,
  navigatorLanguage: string | null | undefined,
  orderedLocales: readonly string[]
): string | null {
  return (
    resolveSupportedLocale(documentLanguage, orderedLocales, orderedLocales) ??
    resolveSupportedLocale(navigatorLanguage, orderedLocales, orderedLocales) ??
    orderedLocales[0] ??
    null
  )
}

const defaultLocale = 'zh-CN'
const defaultLocaleOrder: readonly string[] = Object.freeze([defaultLocale])

/** 应用级共享 i18next 实例。插件应从 @lite-wiki/core 直接导入它。 */
export const localization = i18n

/** 所有插件实际提供过语言包的 Locale。 */
export let SUPPORTED_LOCALES: readonly string[] = Object.freeze([])

/** 当前应用按优先级排列的 Locale。 */
export let LOCALE_ORDER: readonly string[] = Object.freeze([])

let localizationInitialized = false
let configuredLocaleOrder: readonly string[] | undefined
let activeLocaleOrder: readonly string[] = Object.freeze([])
let fallbackLocale = defaultLocale

/** Locale bundle 的全局注册目录。 */
export const localeRegistry = new LocaleRegistry()

/** 修改应用级 Locale 优先级；初始化前配置启动顺序，初始化后更新 fallback 顺序。 */
export function setLocaleOrder(locales: readonly string[]): readonly string[] {
  configuredLocaleOrder = Object.freeze([...normalizeLocaleOrder(locales)])
  if (!localizationInitialized) return configuredLocaleOrder
  refreshLocalizationState()
  return LOCALE_ORDER
}

/** 在运行时注册插件或外部模块提供的 Locale bundle。 */
export function registerLocaleBundle(bundle: LocaleBundle, options?: { signal?: AbortSignal }): void {
  const normalizedBundle = {
    ...bundle,
    locale: normalizeLocale(bundle.locale)
  }
  localeRegistry.register(normalizedBundle, options)

  if (localizationInitialized) {
    // 深合并并允许覆盖：热更新或重复注册同一 bundle 时以最新内容为准。
    localization.addResourceBundle(
      normalizedBundle.locale,
      normalizedBundle.namespace,
      normalizedBundle.messages as ResourceLanguage,
      true,
      true
    )
    refreshLocalizationState()
  }

  options?.signal?.addEventListener(
    'abort',
    () => {
      if (!localizationInitialized) return
      localization.removeResourceBundle(normalizedBundle.locale, normalizedBundle.namespace)
      refreshLocalizationState()
    },
    { once: true }
  )
}

/** 读取应用资源并初始化共享 localization；重复调用时返回同一个实例。 */
export function initializeLocalization(): typeof localization {
  if (localizationInitialized) return localization

  const { resourceStore } = applicationRuntimeContext
  const resources = readLocaleResources(resourceStore)
  refreshLocalizationState()
  const initialLocale =
    selectInitialLocale(document.documentElement.lang, navigator.language, activeLocaleOrder) ?? fallbackLocale

  // 同步初始化：插件在 register 阶段就可能调用 t()，不能等异步加载。
  void localization.init({
    fallbackLng: activeLocaleOrder.length > 0 ? [...activeLocaleOrder] : fallbackLocale,
    initAsync: false,
    interpolation: {
      escapeValue: false
    },
    lng: initialLocale,
    ns: [...new Set(localeRegistry.listBundles().map((bundle) => bundle.namespace))],
    resources,
    supportedLngs: [...SUPPORTED_LOCALES]
  })

  documentLanguageListener = (language) => {
    // 回写 <html lang> 让 DOM 与 i18next 状态一致；observeDocumentLanguage 也以它为输入。
    const resolvedLocale = resolveActiveLocale(language)
    if (document.documentElement.lang !== resolvedLocale) {
      document.documentElement.lang = resolvedLocale
    }
  }
  localization.on('languageChanged', documentLanguageListener)

  document.documentElement.lang = initialLocale
  observeDocumentLanguage()

  localizationInitialized = true
  return localization
}

let documentLanguageObserver: MutationObserver | undefined
let documentLanguageListener: ((language: string) => void) | undefined

export function disposeLocalization(): void {
  documentLanguageObserver?.disconnect()
  documentLanguageObserver = undefined
  if (documentLanguageListener) localization.off('languageChanged', documentLanguageListener)
  documentLanguageListener = undefined
  localizationInitialized = false
}

function observeDocumentLanguage(): void {
  // 允许通过修改 <html lang> 驱动语言切换。回写规范化值会再次触发本 observer，
  // 但此时值已一致会自然终止；比较用解析后的 Locale，避免原始字符串的大小写差异造成循环。
  const documentElement = document.documentElement
  documentLanguageObserver = new MutationObserver(() => {
    const requestedLocale =
      resolveSupportedLocale(documentElement.lang, activeLocaleOrder, activeLocaleOrder) ??
      resolveSupportedLocale(navigator.language, activeLocaleOrder, activeLocaleOrder) ??
      fallbackLocale
    const currentLocale = resolveActiveLocale(localization.resolvedLanguage ?? localization.language)

    if (documentElement.lang !== requestedLocale) {
      documentElement.lang = requestedLocale
    }
    if (requestedLocale !== currentLocale) void localization.changeLanguage(requestedLocale)
  })
  documentLanguageObserver.observe(documentElement, { attributeFilter: ['lang'], attributes: true })
}

function resolveActiveLocale(language: string | null | undefined): string {
  return resolveSupportedLocale(language, activeLocaleOrder, activeLocaleOrder) ?? fallbackLocale
}

function refreshLocalizationState(): void {
  const supportedLocales = localeRegistry.listLocales()
  const preferredLocales = configuredLocaleOrder ?? defaultLocaleOrder
  const orderedLocales = orderLocales(preferredLocales, supportedLocales)

  SUPPORTED_LOCALES = Object.freeze([...supportedLocales])
  LOCALE_ORDER = Object.freeze([...orderedLocales])
  activeLocaleOrder = LOCALE_ORDER
  fallbackLocale = orderedLocales[0] ?? defaultLocale

  if (!localizationInitialized) return

  localization.options.fallbackLng = orderedLocales.length > 0 ? [...orderedLocales] : fallbackLocale
  localization.options.supportedLngs = [...supportedLocales]
  localization.options.ns = [...new Set(localeRegistry.listBundles().map((bundle) => bundle.namespace))]

  const currentLanguage = localization.resolvedLanguage ?? localization.language
  if (resolveSupportedLocale(currentLanguage, activeLocaleOrder, activeLocaleOrder)) return

  const nextLanguage =
    selectInitialLocale(document.documentElement.lang, navigator.language, activeLocaleOrder) ?? fallbackLocale
  if (nextLanguage !== currentLanguage) void localization.changeLanguage(nextLanguage)
}

function readLocaleResources(resourceStore: StoreReader): Resource {
  const resources: Resource = {}
  const bundles: LocaleBundle[] = []
  const bundleKeys = new Set<string>()
  for (const record of resourceStore.listResources({ prefix: '$:/plugins/' })) {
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
  if (!resourceId.startsWith(prefix)) return null

  const relativePath = resourceId.slice(prefix.length)
  // 取最后一个 /locales/：插件 ID 或资源路径里可能包含同名目录；markerIndex 为 0 说明缺少插件 ID 部分。
  const markerIndex = relativePath.lastIndexOf(marker)
  if (markerIndex <= 0) return null

  const namespace = relativePath.slice(0, markerIndex)
  const localeName = relativePath.slice(markerIndex + marker.length).match(/^([^/]+)\.json$/i)?.[1]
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
