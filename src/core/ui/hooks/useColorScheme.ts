import {useEffect, useState, useSyncExternalStore} from 'react'

export type ColorScheme = 'light' | 'dark'
export default function useColorScheme() {
  const systemColorScheme = useSystemColorScheme()
  const userColorScheme = useSyncExternalStore(
    callback => {
      const observer = new MutationObserver((mutations) => {
        for (const m of mutations) if (m.attributeName === 'data-theme') {
          callback()
          break
        }
      })
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme']
      })
      return () => observer.disconnect()
    },
    () => {
      const theme = document.documentElement.dataset['theme']
      return theme && ['light', 'dark'].includes(theme) ? theme as ColorScheme : undefined
    }
  )
  return [
    userColorScheme ?? systemColorScheme,
    {
      value: userColorScheme,
      set(value?: ColorScheme) {
        document.documentElement.dataset['theme'] = value ?? 'light dark'
      }
    }
  ] as const
}

function useSystemColorScheme() {
  const [matchDark, setMatchDark] = useState<boolean>(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mediaQueryList = matchMedia('(prefers-color-scheme: dark)')
    const abortController = new AbortController()
    mediaQueryList.addEventListener('change', event => setMatchDark(event.matches), {signal: abortController.signal})
    return () => abortController.abort()
  }, [])
  return matchDark ? 'dark' : 'light'
}
