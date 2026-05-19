import {resources} from '$:/languages'
import i18n from 'i18next'
import {initReactI18next} from 'react-i18next'

export const LANGUAGE_STORAGE_KEY = 'lite-wiki:language'
export const SUPPORTED_LANGUAGES = ['zh-CN', 'en'] as const

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]

export function normalizeLanguage(language: string | null | undefined): SupportedLanguage {
  if (language === 'zh-CN' || language === 'en') return language
  if (language?.toLowerCase().startsWith('zh')) return 'zh-CN'
  return 'en'
}

function detectInitialLanguage(): SupportedLanguage {
  if (typeof window === 'undefined') return 'zh-CN'

  const storedLanguage = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
  if (storedLanguage) {
    return normalizeLanguage(storedLanguage)
  }

  for (const language of window.navigator.languages) {
    const normalizedLanguage = normalizeLanguage(language)
    if (SUPPORTED_LANGUAGES.includes(normalizedLanguage)) {
      return normalizedLanguage
    }
  }

  return normalizeLanguage(window.navigator.language)
}

void i18n
  .use(initReactI18next)
  .init({
    fallbackLng: 'zh-CN',
    initAsync: false,
    interpolation: {
      escapeValue: false,
    },
    lng: detectInitialLanguage(),
    resources,
    supportedLngs: [...SUPPORTED_LANGUAGES],
  })

if (typeof window !== 'undefined') {
  i18n.on('languageChanged', (language) => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, normalizeLanguage(language))
    document.documentElement.lang = normalizeLanguage(language)
  })

  document.documentElement.lang = normalizeLanguage(i18n.resolvedLanguage ?? i18n.language)
}

export default i18n
