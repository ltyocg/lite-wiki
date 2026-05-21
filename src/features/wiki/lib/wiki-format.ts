import type {TFunction} from 'i18next'
import {normalizeLanguage, type SupportedLanguage} from '../../../core/i18n.ts'
import type {ThemeMode} from '../../../core/theme.ts'

export function normalizeAppLanguage(language: string): SupportedLanguage {
  return normalizeLanguage(language)
}

export function getSortLocale(language: SupportedLanguage): string {
  return language === 'zh-CN' ? 'zh-Hans-CN' : 'en'
}

export function getDateLocale(language: SupportedLanguage): string {
  return language === 'zh-CN' ? 'zh-CN' : 'en-US'
}

export function formatDate(value: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(getDateLocale(language), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

export function getLanguageLabel(t: TFunction, language: SupportedLanguage): string {
  return language === 'zh-CN' ? t('languageOptionZhCN') : t('languageOptionEn')
}

export function getThemeModeLabel(t: TFunction, themeMode: ThemeMode): string {
  if (themeMode === 'light') return t('themeOptionLight')
  if (themeMode === 'dark') return t('themeOptionDark')
  return t('themeOptionSystem')
}
