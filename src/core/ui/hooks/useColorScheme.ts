import {useEffect, useState} from 'react'

export type ColorScheme = 'light' | 'dark'
export const COLOR_SCHEME_STORAGE_KEY = 'lite-wiki.color-scheme'
export const SYSTEM_COLOR_SCHEME = 'light dark'
const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)'

export function readColorScheme(theme = typeof document === 'undefined'
  ? undefined
  : window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)): ColorScheme | undefined {
  return theme === 'light' || theme === 'dark' ? theme : undefined
}

export function readResolvedColorScheme(
  theme = typeof document === 'undefined'
    ? undefined
    : document.documentElement.dataset['theme'],
  prefersDark = typeof window !== 'undefined' && window.matchMedia(DARK_MEDIA_QUERY).matches,
): ColorScheme {
  return (theme === 'light' || theme === 'dark' ? theme : undefined) ?? (prefersDark ? 'dark' : 'light')
}

export function applyColorScheme(
  colorScheme = typeof document === 'undefined'
    ? undefined
    : readColorScheme(),
  targetDocument: Document = document,
): string {
  const nextTheme = colorScheme ?? SYSTEM_COLOR_SCHEME
  targetDocument.documentElement.dataset['theme'] = nextTheme
  return nextTheme
}

export function useResolvedColorScheme() {
  const [resolvedColorScheme, setResolvedColorScheme] = useState<ColorScheme>(() => (
    typeof document === 'undefined' ? 'light' : readResolvedColorScheme()
  ))

  useEffect(() => {
    if (typeof window === 'undefined') return

    const mediaQuery = window.matchMedia(DARK_MEDIA_QUERY)
    const updateResolvedColorScheme = () => {
      setResolvedColorScheme(readResolvedColorScheme(document.documentElement.dataset['theme'], mediaQuery.matches))
    }
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== COLOR_SCHEME_STORAGE_KEY) return
      applyColorScheme(readColorScheme())
      updateResolvedColorScheme()
    }
    const observer = new MutationObserver(updateResolvedColorScheme)

    applyColorScheme(readColorScheme())
    updateResolvedColorScheme()
    mediaQuery.addEventListener('change', updateResolvedColorScheme)
    window.addEventListener('storage', handleStorage)
    observer.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']})

    return () => {
      mediaQuery.removeEventListener('change', updateResolvedColorScheme)
      window.removeEventListener('storage', handleStorage)
      observer.disconnect()
    }
  }, [])

  return resolvedColorScheme
}

export default function useColorScheme() {
  const [colorScheme, setColorScheme] = useState<ColorScheme | undefined>(() => readColorScheme())

  useEffect(() => {
    if (typeof window === 'undefined') return

    if (colorScheme) {
      window.localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, colorScheme)
    } else {
      window.localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY)
    }

    applyColorScheme(colorScheme)
  }, [colorScheme])

  return [colorScheme, setColorScheme] as const
}
