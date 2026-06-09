import LiteWiki from '#lite-wiki/runtime'
import type {Resource, ResourceLanguage} from 'i18next'
import i18n from 'i18next'
import {initReactI18next} from 'react-i18next'

const defaultFallbackLanguage = 'zh-CN'
const resources = readLanguageResources()
const fallbackLanguage = resolveFallbackLanguage(resources)

export const SUPPORTED_LANGUAGES = Object.keys(resources)

function detectInitialLanguage(): string {
  if (typeof window === 'undefined') return fallbackLanguage
  for (const language of window.navigator.languages) {
    const resolvedLanguage = normalizeLanguage(language, SUPPORTED_LANGUAGES, fallbackLanguage)
    if (SUPPORTED_LANGUAGES.includes(resolvedLanguage)) return resolvedLanguage
  }
  return normalizeLanguage(window.navigator.language, SUPPORTED_LANGUAGES, fallbackLanguage)
}

void i18n
  .use(initReactI18next)
  .init({
    fallbackLng: fallbackLanguage,
    initAsync: false,
    interpolation: {
      escapeValue: false
    },
    lng: detectInitialLanguage(),
    resources,
    supportedLngs: [...SUPPORTED_LANGUAGES]
  })

if (typeof window !== 'undefined') {
  i18n.on('languageChanged', (language) => {
    document.documentElement.lang = normalizeLanguage(language, SUPPORTED_LANGUAGES, fallbackLanguage)
  })
  document.documentElement.lang = normalizeLanguage(i18n.resolvedLanguage ?? i18n.language, SUPPORTED_LANGUAGES, fallbackLanguage)
}

function readLanguageResources(): Resource {
  const resources: Resource = {}
  for (const component of LiteWiki.listComponents()) {
    if (component.type !== 'application/json') continue
    const match = component.path.match(/^\$:\/languages\/([^/]+)\.json$/i)
    if (!match) continue
    const language = match[1]
    const bundle = parseLanguageBundle(component.path, component.text)
    if (!bundle) continue
    resources[language] = bundle
  }
  return resources
}

function resolveFallbackLanguage(resources: Resource): string {
  return resources[defaultFallbackLanguage] ? defaultFallbackLanguage : Object.keys(resources)[0] ?? defaultFallbackLanguage
}

function normalizeLanguage(
  language: string | null | undefined,
  supportedLanguages: readonly string[],
  fallbackLanguage: string
): string {
  if (!language) return fallbackLanguage
  const exactMatch = findSupportedLanguage(language, supportedLanguages)
  if (exactMatch) return exactMatch
  const normalizedLanguage = language.toLowerCase()
  if (normalizedLanguage.startsWith('zh') && supportedLanguages.includes(defaultFallbackLanguage)) return defaultFallbackLanguage
  const baseLanguage = normalizedLanguage.split('-')[0]
  const baseMatch = supportedLanguages.find((candidate) => {
    const normalizedCandidate = candidate.toLowerCase()
    return normalizedCandidate === baseLanguage || normalizedCandidate.startsWith(`${baseLanguage}-`)
  })
  return baseMatch ?? fallbackLanguage
}

function findSupportedLanguage(language: string, supportedLanguages: readonly string[]): string | null {
  const normalizedLanguage = language.toLowerCase()
  for (const candidate of supportedLanguages) if (candidate.toLowerCase() === normalizedLanguage) return candidate
  return null
}

function parseLanguageBundle(componentPath: string, source: string): ResourceLanguage | null {
  try {
    const parsed = JSON.parse(source) as unknown
    return normalizeLanguageBundle(parsed)
  } catch (error) {
    console.warn(`无法解析语言资源 ${componentPath}，已跳过。`, error)
    return null
  }
}

function normalizeLanguageBundle(value: unknown) {
  if (!isRecord(value)) return null
  return (isRecord(value.translation) ? value : {translation: value}) as ResourceLanguage
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export default i18n
