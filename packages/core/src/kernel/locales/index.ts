/** BCP 47 Locale 标识；实际规范化由 Intl.Locale 完成。 */
export type LocaleId = string

/** Locale bundle 的逻辑命名空间。 */
export type LocaleNamespace = string

/** Locale 消息树；内核不限制具体消息结构。 */
export type LocaleMessages = Readonly<Record<string, unknown>>

/** 一个插件在一个 Locale 和命名空间下提供的消息包。 */
export interface LocaleBundle {
  /** bundle 在构建产物中的稳定 ID。 */
  id: string
  /** 规范化后的 BCP 47 Locale。 */
  locale: LocaleId
  /** 当前命名空间的消息内容。 */
  messages: LocaleMessages
  /** 用于区分同一 Locale 下不同领域消息的命名空间。 */
  namespace: LocaleNamespace
  /** 提供该 bundle 的插件 ID。 */
  pluginId: string
  /** 可选的消息包版本。 */
  version?: string
}

/** Locale bundle 的注册和查询接口。 */
export interface LocaleRegistry {
  /** 按规范化 Locale 和命名空间获取消息包。 */
  getBundle(locale: LocaleId, namespace: LocaleNamespace): LocaleBundle | undefined
  /** 返回当前已注册消息包的快照。 */
  listBundles(): readonly LocaleBundle[]
  /** 返回当前所有 Locale，并按字符串排序。 */
  listLocales(): readonly LocaleId[]
  /** 注册 bundle；signal 终止时自动移除该 bundle。 */
  register(bundle: LocaleBundle, options?: { signal?: AbortSignal }): void
}

/** 创建一个空的 Locale Registry。 */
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
    register(bundle, options) {
      options?.signal?.throwIfAborted()
      if (!bundle.id) throw new Error('Locale bundle ID 不能为空。')
      if (!bundle.pluginId) throw new Error('Locale bundle pluginId 不能为空。')
      if (!bundle.namespace) throw new Error('Locale bundle namespace 不能为空。')

      // 只在注册边界规范化一次，查询时即可直接按相同规则生成 key。
      const normalizedBundle = {
        ...bundle,
        locale: normalizeLocale(bundle.locale),
      }
      const key = bundleKey(normalizedBundle.locale, normalizedBundle.namespace)
      if (bundles.has(key)) {
        throw new Error(`Locale bundle 已注册：${normalizedBundle.locale}/${normalizedBundle.namespace}`)
      }
      bundles.set(key, normalizedBundle)

      options?.signal?.addEventListener(
        'abort',
        () => {
          if (bundles.get(key) === normalizedBundle) bundles.delete(key)
        },
        { once: true },
      )
    },
  }
}

/** 组合 Locale 和命名空间，形成 Registry 内部唯一键。 */
function bundleKey(locale: LocaleId, namespace: LocaleNamespace): string {
  return `${locale}/${namespace}`
}

/** 使用浏览器 Intl 实现 BCP 47 的解析和规范化，不维护自定义转换规则。 */
function normalizeLocale(locale: LocaleId): LocaleId {
  return new Intl.Locale(locale).toString()
}
