import type { Resource, ResourceLanguage } from 'i18next'
import i18n from 'i18next'
import {
  type ApplicationManifest,
  applicationManifestPath,
  createLocaleRegistry,
  type LocaleMessages,
} from '../../kernel/index.ts'
import { getApplicationResourceStore } from '../browser/application-resource-context.ts'

const defaultFallbackLanguage = 'zh-CN'
export const localeRegistry = createLocaleRegistry({ defaultLocale: defaultFallbackLanguage })
const resources = readLocaleResources()
const fallbackLanguage = resolveFallbackLanguage(localeRegistry.listLocales())
const supportedLanguages = localeRegistry.listLocales()

export const SUPPORTED_LANGUAGES = supportedLanguages

const initialLanguage = detectInitialLanguage()
localeRegistry.setLocale(initialLanguage)

void i18n.init({
  defaultNS: 'workspace-ui',
  fallbackLng: fallbackLanguage,
  initAsync: false,
  interpolation: {
    escapeValue: false,
  },
  lng: localeRegistry.getLocale(),
  ns: [...new Set(localeRegistry.listBundles().map((bundle) => bundle.namespace))],
  resources,
  supportedLngs: [...SUPPORTED_LANGUAGES],
})

localeRegistry.subscribe(({ locale }) => {
  if (i18n.language !== locale) void i18n.changeLanguage(locale)
})

i18n.on('languageChanged', (language) => {
  const resolvedLanguage = normalizeLanguage(language, SUPPORTED_LANGUAGES, fallbackLanguage)
  if (localeRegistry.getLocale() !== resolvedLanguage) localeRegistry.setLocale(resolvedLanguage)
  if (typeof document !== 'undefined') document.documentElement.lang = resolvedLanguage
})

if (typeof document !== 'undefined') {
  document.documentElement.lang = localeRegistry.getLocale()
}

function detectInitialLanguage(): string {
  if (typeof window === 'undefined') return fallbackLanguage
  for (const language of window.navigator.languages) {
    const resolvedLanguage = normalizeLanguage(language, SUPPORTED_LANGUAGES, fallbackLanguage)
    if (SUPPORTED_LANGUAGES.includes(resolvedLanguage)) return resolvedLanguage
  }
  return normalizeLanguage(window.navigator.language, SUPPORTED_LANGUAGES, fallbackLanguage)
}

function readLocaleResources(): Resource {
  const resources: Resource = {}
  const manifestText = readText(applicationManifestPath)
  if (!manifestText) return resources

  const manifest = JSON.parse(manifestText) as ApplicationManifest
  for (const localeManifest of manifest.locales) {
    const source = readText(localeManifest.path)
    if (!source) continue
    const messages = parseLocaleMessages(localeManifest.path, source)
    if (!messages) continue

    const namespace = localeManifest.namespace
    localeRegistry.register({
      id: `${localeManifest.pluginId}.${localeManifest.locale}`,
      locale: localeManifest.locale,
      messages,
      namespace,
      pluginId: localeManifest.pluginId,
    })
    const languageResources = (resources[localeManifest.locale] ??= {}) as Record<string, ResourceLanguage>
    languageResources[namespace] = messages as ResourceLanguage
  }
  return resources
}

function readText(path: string): string | null {
  const content = getApplicationResourceStore().read(path)
  return content?.kind === 'text' ? content.text : null
}

function resolveFallbackLanguage(locales: readonly string[]): string {
  return locales.includes(defaultFallbackLanguage) ? defaultFallbackLanguage : (locales[0] ?? defaultFallbackLanguage)
}

function normalizeLanguage(
  language: string | null | undefined,
  supportedLocales: readonly string[],
  fallbackLanguage: string,
): string {
  if (!language) return fallbackLanguage
  const exactMatch = findSupportedLanguage(language, supportedLocales)
  if (exactMatch) return exactMatch
  const normalizedLanguage = language.toLowerCase()
  if (normalizedLanguage.startsWith('zh') && supportedLocales.includes(defaultFallbackLanguage))
    return defaultFallbackLanguage
  const baseLanguage = normalizedLanguage.split('-')[0]
  const baseMatch = supportedLocales.find((candidate) => {
    const normalizedCandidate = candidate.toLowerCase()
    return normalizedCandidate === baseLanguage || normalizedCandidate.startsWith(`${baseLanguage}-`)
  })
  return baseMatch ?? fallbackLanguage
}

function findSupportedLanguage(language: string, supportedLocales: readonly string[]): string | null {
  const normalizedLanguage = language.toLowerCase()
  for (const candidate of supportedLocales) if (candidate.toLowerCase() === normalizedLanguage) return candidate
  return null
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
