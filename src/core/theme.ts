export const THEME_STORAGE_KEY = 'lite-wiki:theme-mode'
export const THEME_MEDIA_QUERY = '(prefers-color-scheme: dark)'
export const THEME_MODES = ['system', 'light', 'dark'] as const

export type ThemeMode = (typeof THEME_MODES)[number]
export type ResolvedTheme = 'light' | 'dark'

export function normalizeThemeMode(themeMode: string | null | undefined): ThemeMode {
  if (themeMode === 'light' || themeMode === 'dark' || themeMode === 'system') return themeMode
  return 'system'
}

export function loadStoredThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system'
  return normalizeThemeMode(window.localStorage.getItem(THEME_STORAGE_KEY))
}

export function detectSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia(THEME_MEDIA_QUERY).matches ? 'dark' : 'light'
}

export function resolveThemeMode(themeMode: ThemeMode): ResolvedTheme {
  return themeMode === 'system' ? detectSystemTheme() : themeMode
}

export function applyThemeMode(themeMode: ThemeMode): ResolvedTheme {
  const resolvedTheme = resolveThemeMode(themeMode)
  if (typeof document === 'undefined') return resolvedTheme
  document.documentElement.dataset.themeMode = themeMode
  document.documentElement.dataset.themeResolved = resolvedTheme
  document.documentElement.style.colorScheme = resolvedTheme
  return resolvedTheme
}
