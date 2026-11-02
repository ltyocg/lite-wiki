/** wiki-domain 校验错误的插值值；显示侧按 translationKey 翻译。 */
export type WikiDomainErrorValues = Record<string, string | number>

/**
 * 带翻译信息的领域校验错误。
 * message 是英文开发者诊断文本；用户可见文案由显示侧用 translationKey + values 查 locale 得到，
 * key 的 namespace 归 wiki-domain 自己声明，使用方不做跨包查表。
 */
export type WikiDomainError = Error & {
  translationKey?: string
  values?: WikiDomainErrorValues
}

/** translationKey 使用 wiki-domain 自己的 namespace 和 locale key 名。 */
export function createWikiDomainError(
  message: string,
  translationKey: string,
  values?: WikiDomainErrorValues
): WikiDomainError {
  const error = new Error(message) as WikiDomainError
  error.translationKey = `@lite-wiki/wiki-domain:${translationKey}`
  if (values) error.values = values
  return error
}
