import {useEffect, useState} from 'react'

export type ColorScheme = 'light' | 'dark'
export default function useColorScheme() {
  const systemColorScheme = useSystemColorScheme()
  const [userColorScheme, setUserColorScheme] = useState<ColorScheme | undefined>(() => {
    const theme = document.documentElement.dataset['theme'] ?? ''
    return ['light', 'dark'].includes(theme) ? theme as ColorScheme : undefined
  })
  useEffect(() => {
    document.documentElement.dataset['theme'] = userColorScheme ?? 'light dark'
  }, [userColorScheme])
  return [userColorScheme ?? systemColorScheme, setUserColorScheme] as const
}

const mediaQueryList = matchMedia('(prefers-color-scheme: dark)')

function useSystemColorScheme() {
  const [matchDark, setMatchDark] = useState<boolean>(mediaQueryList.matches)
  useEffect(() => {
    const abortController = new AbortController()
    mediaQueryList.addEventListener('change', event => setMatchDark(event.matches), {signal: abortController.signal})
    return () => abortController.abort()
  }, [])
  return matchDark ? 'dark' : 'light'
}
