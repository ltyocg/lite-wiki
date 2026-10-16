/** Locale 消息树；Platform 不限制具体消息结构。 */
export type LocaleMessages = Readonly<Record<string, unknown>>

/** 使用浏览器 Intl 实现 BCP 47 的解析和规范化。 */
export function normalizeLocale(locale: string): string {
  return new Intl.Locale(locale).toString()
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
    return [...new Set([...this.#bundles.values()].map((bundle) => bundle.locale))].sort()
  }

  /** 注册 bundle；signal 终止时自动移除该 bundle。 */
  register(bundle: LocaleBundle, options?: { signal?: AbortSignal }): void {
    options?.signal?.throwIfAborted()
    if (!bundle.namespace) throw new Error('Locale bundle namespace 不能为空。')

    // 只在注册边界规范化一次，查询时即可直接按相同规则生成 key。
    const normalizedBundle = {
      ...bundle,
      locale: normalizeLocale(bundle.locale),
    }
    const key = this.#bundleKey(normalizedBundle.locale, normalizedBundle.namespace)
    if (this.#bundles.has(key)) {
      throw new Error(`Locale bundle 已注册：${normalizedBundle.locale}/${normalizedBundle.namespace}`)
    }
    this.#bundles.set(key, normalizedBundle)

    options?.signal?.addEventListener(
      'abort',
      () => {
        if (this.#bundles.get(key) === normalizedBundle) this.#bundles.delete(key)
      },
      { once: true },
    )
  }

  /** 组合 Locale 和命名空间，形成 Registry 内部唯一键。 */
  #bundleKey(locale: string, namespace: string): string {
    return `${locale}/${namespace}`
  }
}
