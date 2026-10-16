export function resolveSupportedLanguage(
  language: string | null | undefined,
  supportedLocales: readonly string[],
): string | null {
  if (!language) return null

  const normalizedLanguage = language.toLowerCase()
  const exactMatch = supportedLocales.find((candidate) => candidate.toLowerCase() === normalizedLanguage)
  if (exactMatch) return exactMatch

  if (normalizedLanguage.startsWith('zh') && supportedLocales.includes('zh-CN')) return 'zh-CN'

  const baseLanguage = normalizedLanguage.split('-')[0]
  return (
    supportedLocales.find((candidate) => {
      const normalizedCandidate = candidate.toLowerCase()
      return normalizedCandidate === baseLanguage || normalizedCandidate.startsWith(`${baseLanguage}-`)
    }) ?? null
  )
}

export function detectInitialLanguage(
  preferredLanguages: readonly (string | null | undefined)[],
  supportedLocales: readonly string[],
  fallbackLanguage: string,
): string {
  for (const language of preferredLanguages) {
    const resolvedLanguage = resolveSupportedLanguage(language, supportedLocales)
    if (resolvedLanguage) return resolvedLanguage
  }
  return fallbackLanguage
}
