import type {Disposable} from '../plugin-types.ts'

export type LocaleId = string
export type LocaleNamespace = string
export type LocaleMessages = Readonly<Record<string, unknown>>

export type LocaleBundle = {
  id: string
  locale: LocaleId
  messages: LocaleMessages
  namespace: LocaleNamespace
  pluginId: string
  version?: string
}

export type LocaleChange = {
  locale: LocaleId
  previousLocale: LocaleId
}

export type LocaleRegistry = {
  getBundle(locale: LocaleId, namespace: LocaleNamespace): LocaleBundle | undefined
  getLocale(): LocaleId
  listBundles(): readonly LocaleBundle[]
  listLocales(): readonly LocaleId[]
  register(bundle: LocaleBundle): Disposable
  setLocale(locale: LocaleId): void
  subscribe(listener: (change: LocaleChange) => void): Disposable
}
