import {useEffect, useState} from 'react'

export type ColorScheme = 'light' | 'dark'
export const SYSTEM_COLOR_SCHEME = 'light dark'
const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)'

export function readColorScheme(): ColorScheme | undefined {
  if (typeof document === 'undefined') return undefined
  const theme = document.documentElement.dataset['theme']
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
  colorScheme?: ColorScheme,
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
    const observer = new MutationObserver(updateResolvedColorScheme)

    updateResolvedColorScheme()
    mediaQuery.addEventListener('change', updateResolvedColorScheme)
    observer.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']})

    return () => {
      mediaQuery.removeEventListener('change', updateResolvedColorScheme)
      observer.disconnect()
    }
  }, [])

  return resolvedColorScheme
}

export default function useColorScheme() {
  const [colorScheme, setColorScheme] = useState<ColorScheme | undefined>(() => readColorScheme())

  useEffect(() => {
    if (typeof window === 'undefined') return
    applyColorScheme(colorScheme)
  }, [colorScheme])

  return [colorScheme, setColorScheme] as const
}
