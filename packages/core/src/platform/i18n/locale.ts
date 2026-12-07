/** Locale 消息树；Core 不限制具体消息结构。 */
export type LocaleMessages = Readonly<Record<string, unknown>>

const normalizedLocaleCache = new Map<string, string>()
const baseLanguageCache = new Map<string, string>()

/** 使用浏览器 Intl 实现 BCP 47 的解析和规范化。 */
export function normalizeLocale(locale: string): string {
  const value = locale.trim()
  if (!value) throw new RangeError('Locale cannot be empty.')
  const cached = normalizedLocaleCache.get(value)
  if (cached !== undefined) return cached
  const normalized = new Intl.Locale(value).toString()
  if (normalizedLocaleCache.size < 256) normalizedLocaleCache.set(value, normalized)
  return normalized
}

function localeBaseLanguage(locale: string): string {
  const cached = baseLanguageCache.get(locale)
  if (cached !== undefined) return cached
  const language = new Intl.Locale(locale).language
  if (baseLanguageCache.size < 256) baseLanguageCache.set(locale, language)
  return language
}

/** 规范化并去重 Locale 列表，同时保留首次出现的顺序。 */
function normalizeLocaleOrder(locales: readonly string[]): readonly string[] {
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
    const normalizedBundle = { ...bundle, locale: normalizeLocale(bundle.locale) }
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

  const baseLanguage = localeBaseLanguage(normalizedLanguage)
  const orderedLocales = orderLocales(preferredLocales, normalizedSupportedLocales)
  return orderedLocales.find((candidate) => localeBaseLanguage(candidate) === baseLanguage) ?? null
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
