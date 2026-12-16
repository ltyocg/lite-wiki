export type TranslationValues = Readonly<Record<string, string | number>>
export type Translate = (key: string, values?: TranslationValues) => string

export interface Localization {
  readonly language: string
  t: Translate
  changeLanguage(language: string): Promise<void>
  /** 不指定语言时，调用翻译函数时读取当前语言。 */
  forNamespace(namespace: string, language?: string): Translate
  subscribe(listener: () => void, options?: { signal?: AbortSignal }): () => void
}
