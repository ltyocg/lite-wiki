import type { Resource, ResourceLanguage } from 'i18next'
import i18n from 'i18next'
import type { ResourceStore } from '../../kernel/resources/index.ts'
import { getApplicationRuntimeContext } from '../browser/application-runtime-context.ts'
import { type LocaleMessages, LocaleRegistry, normalizeLocale } from './locale-registry.ts'
import { detectInitialLanguage, resolveSupportedLanguage } from './locale-resolution.ts'

const defaultFallbackLanguage = 'zh-CN'
export const localeRegistry = new LocaleRegistry()
const resources = readLocaleResources()
const fallbackLanguage = resolveFallbackLanguage(localeRegistry.listLocales())
const supportedLanguages = localeRegistry.listLocales()

export const SUPPORTED_LANGUAGES = Object.freeze([...supportedLanguages])

const initialLanguage = detectInitialLanguage(
  typeof window === 'undefined' ? [] : [...window.navigator.languages, window.navigator.language],
  SUPPORTED_LANGUAGES,
  fallbackLanguage,
)

void i18n.init({
  fallbackLng: fallbackLanguage,
  initAsync: false,
  interpolation: {
    escapeValue: false,
  },
  lng: initialLanguage,
  ns: [...new Set(localeRegistry.listBundles().map((bundle) => bundle.namespace))],
  resources,
  supportedLngs: [...SUPPORTED_LANGUAGES],
})

i18n.on('languageChanged', (language) => {
  const resolvedLanguage = normalizeLanguage(language, SUPPORTED_LANGUAGES, fallbackLanguage)
  if (typeof document !== 'undefined' && document.documentElement.lang !== resolvedLanguage) {
    document.documentElement.lang = resolvedLanguage
  }
})

if (typeof document !== 'undefined') {
  document.documentElement.lang = initialLanguage
  observeDocumentLanguage()
}

function observeDocumentLanguage(): void {
  if (typeof MutationObserver === 'undefined') return

  const documentElement = document.documentElement
  new MutationObserver(() => {
    const language = normalizeLanguage(documentElement.lang, SUPPORTED_LANGUAGES, fallbackLanguage)
    const currentLanguage = normalizeLanguage(
      i18n.resolvedLanguage ?? i18n.language,
      SUPPORTED_LANGUAGES,
      fallbackLanguage,
    )
    if (language !== currentLanguage) void i18n.changeLanguage(language)
  }).observe(documentElement, { attributeFilter: ['lang'], attributes: true })
}

function readLocaleResources(): Resource {
  const resources: Resource = {}
  const { manifest, resourceStore } = getApplicationRuntimeContext()
  for (const localeManifest of manifest.locales) {
    const source = readText(resourceStore, localeManifest.path)
    if (!source) continue
    const messages = parseLocaleMessages(localeManifest.path, source)
    if (!messages) continue

    const locale = normalizeLocale(localeManifest.locale)
    const namespace = localeManifest.namespace
    localeRegistry.register({
      locale,
      messages,
      namespace,
    })
    const languageResources = (resources[locale] ??= {}) as Record<string, ResourceLanguage>
    languageResources[namespace] = messages as ResourceLanguage
  }
  return resources
}

function readText(store: ResourceStore, path: string): string | null {
  const record = store.read(path)
  return record?.content.kind === 'text' ? record.content.text : null
}

function resolveFallbackLanguage(locales: readonly string[]): string {
  return locales.includes(defaultFallbackLanguage) ? defaultFallbackLanguage : (locales[0] ?? defaultFallbackLanguage)
}

function normalizeLanguage(
  language: string | null | undefined,
  supportedLocales: readonly string[],
  fallbackLanguage: string,
): string {
  return resolveSupportedLanguage(language, supportedLocales) ?? fallbackLanguage
}

function parseLocaleMessages(componentPath: string, source: string): LocaleMessages | null {
  try {
    const value = JSON.parse(source) as unknown
    if (!isRecord(value)) return null
    return (isRecord(value.translation) ? value.translation : value) as LocaleMessages
  } catch (error) {
    console.warn(`无法解析语言资源 ${componentPath}，已跳过。`, error)
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export default i18n
