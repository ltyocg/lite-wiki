import {useEffect, useState} from 'react'

type ColorScheme = 'light' | 'dark'
export default function useColorScheme() {
  const [colorScheme, setColorScheme] = useState<ColorScheme | undefined>(() => {
    const theme = document.documentElement.dataset['theme'] ?? ''
    return ['light', 'dark'].includes(theme) ? theme as ColorScheme : undefined
  })
  useEffect(() => {
    document.documentElement.dataset['theme'] = colorScheme ?? 'light dark'
  }, [colorScheme])
  return [colorScheme, setColorScheme]
}