/** React 刷新插桩需要的词法位置；Build Host 和插件运行时共用转换实现。 */
export type RefreshToken = {
  start: number
  end: number
  scopeDepth: number
  isType: boolean
  identifierRole: number | null
}

export type RefreshParsedSource = {
  tokens: readonly RefreshToken[]
  scopes: readonly { startTokenIndex: number; endTokenIndex: number; isFunctionScope: boolean }[]
}

const builtInHooks = new Set([
  'use',
  'useState',
  'useReducer',
  'useEffect',
  'useLayoutEffect',
  'useInsertionEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useContext',
  'useImperativeHandle',
  'useDebugValue',
  'useId',
  'useTransition',
  'useDeferredValue',
  'useSyncExternalStore',
  'useOptimistic',
  'useActionState',
  'useEffectEvent',
])

/** 构建和实时编译使用相同的注册 ID 与 Hook 签名，修改渲染代码不改变状态身份。 */
export function instrumentReactRefresh(source: string, parsed: RefreshParsedSource): string {
  const tokens = parsed.tokens
  const text = (index: number) => source.slice(tokens[index]?.start ?? 0, tokens[index]?.end ?? 0)
  const stringRange = (index: number) => {
    const token = tokens[index]
    if (!token) return null
    if (/^['"]/.test(text(index))) return { start: token.start, end: token.end, raw: text(index) }
    // Sucrase 将静态模板字符串拆为反引号、内容和反引号三个 token。
    if (text(index) === '`' && text(index + 2) === '`') {
      const end = tokens[index + 2]!.end
      return { start: token.start, end, raw: source.slice(token.start, end) }
    }
    return null
  }
  const registered = new Set<string>()
  const hookAliases = new Map<string, string>()
  for (let index = 0; index < tokens.length; index++) {
    if (text(index) === '$RefreshReg$' && text(index + 1) === '(') registered.add(text(index + 2))
    if (/^use(?:[A-Z0-9]|$)/.test(text(index)) && text(index + 1) === 'as')
      hookAliases.set(text(index + 2), text(index))
  }
  const candidates: Array<{ name: string; index: number; end: number }> = []
  const edits: Array<{ start: number; end: number; value: string }> = []
  let defaultBinding: string | undefined
  let defaultComponentBinding: string | undefined
  const bindingNames = new Set(tokens.map((_, index) => text(index)))
  const functionScopes = parsed.scopes
    .filter((scope) => scope.isFunctionScope && scope.startTokenIndex > 0)
    .toSorted((left, right) => left.startTokenIndex - right.startTokenIndex)
  const endOfFunction = (index: number) => {
    const nextDeclaration = tokens.findIndex(
      (token, next) => next > index && token.scopeDepth === 0 && token.identifierRole === 2 && !token.isType,
    )
    const limit = nextDeclaration < 0 ? tokens.length : nextDeclaration
    return (
      functionScopes.find((scope) => scope.startTokenIndex > index && scope.startTokenIndex < limit)?.endTokenIndex ??
      limit
    )
  }
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!
    const name = text(index)
    if (
      !token.isType &&
      token.identifierRole === 2 &&
      token.scopeDepth === 0 &&
      (/^(?:[A-Z]|use[A-Z0-9])/.test(name) || registered.has(name))
    ) {
      candidates.push({ name, index, end: endOfFunction(index) })
    }
    if (token.scopeDepth === 0 && name === 'as' && text(index + 1) === 'default')
      defaultComponentBinding = text(index - 1)
    if (token.isType || token.scopeDepth !== 0 || name !== 'export' || text(index + 1) !== 'default') continue
    let valueIndex = index + 2
    if (text(valueIndex) === 'async') valueIndex++
    if (['function', 'class'].includes(text(valueIndex)) && tokens[valueIndex + 1]?.identifierRole === 2) {
      defaultComponentBinding = text(valueIndex + 1)
      continue
    }
    if (tokens[valueIndex]?.identifierRole !== null && /^[A-Za-z_$][\w$]*$/.test(text(valueIndex))) {
      defaultComponentBinding = text(valueIndex)
      continue
    }
    let binding = 'LiteWikiDefaultComponent'
    while (bindingNames.has(binding)) binding += '_'
    bindingNames.add(binding)
    defaultBinding = binding
    defaultComponentBinding = binding
    edits.push({ start: token.start, end: tokens[index + 1]!.end, value: `const ${binding} =` })
    candidates.push({ name: binding, index: valueIndex, end: endOfFunction(valueIndex) })
  }
  const registrations: string[] = []
  const signatureRegistrations: string[] = []
  for (const candidate of candidates) {
    const hooks: string[] = []
    const customHooks = new Set<string>()
    let forceReset = false
    for (let index = candidate.index + 1; index < candidate.end; index++) {
      const token = tokens[index]!
      const name = hookAliases.get(text(index)) ?? text(index)
      if (
        token.isType ||
        !/^(?:use[A-Z0-9]|use$)/.test(name) ||
        text(index + 1) !== '(' ||
        [2, 3, 4, 9].includes(token.identifierRole ?? -1)
      )
        continue
      hooks.push(name)
      if (builtInHooks.has(name)) continue
      let start = index
      while (text(start - 1) === '.' && /^[A-Za-z_$][\w$]*$/.test(text(start - 2))) start -= 2
      const root = text(start)
      const available = tokens.some(
        (decl, next) => text(next) === root && decl.scopeDepth === 0 && [2, 9].includes(decl.identifierRole ?? -1),
      )
      if (available) customHooks.add(source.slice(tokens[start]!.start, token.end))
      else forceReset = true
    }
    const { name } = candidate
    if (registered.has(name)) {
      for (let index = 0; index < tokens.length; index++) {
        const tag = stringRange(index + 4)
        if (
          text(index) === '$RefreshReg$' &&
          text(index + 1) === '(' &&
          text(index + 2) === name &&
          tag &&
          (name === defaultComponentBinding || /^(['"`])\$default\1$/.test(tag.raw))
        ) {
          edits.push({
            start: tag.start,
            end: tag.end,
            value: JSON.stringify(name === defaultComponentBinding ? '$default' : name),
          })
        }
        if (
          text(index) !== '$RefreshSig$' ||
          text(index + 1) !== '(' ||
          text(index + 2) !== ')' ||
          text(index + 3) !== '(' ||
          text(index + 4) !== name
        )
          continue
        let end = index + 4
        let depth = 1
        while (end < tokens.length && depth > 0) {
          if (text(end) === '(') depth++
          if (text(end) === ')') depth--
          if (depth > 0) end++
        }
        if (depth === 0)
          edits.push({
            start: tokens[index + 4]!.start,
            end: tokens[end]!.start,
            value: `${name}, ${JSON.stringify(hooks.join('|'))}, ${forceReset}, () => [${[...customHooks].join(',')}]`,
          })
      }
      continue
    }
    const guard = `(typeof ${name} === 'function') || (typeof ${name} === 'object' && ${name} !== null)`
    const registration = `if (typeof $RefreshReg$ === 'function' && (${guard})) $RefreshReg$(${name}, ${JSON.stringify(name === defaultComponentBinding ? '$default' : name)});`
    if (name === defaultComponentBinding) registrations.unshift(registration)
    else registrations.push(registration)
    signatureRegistrations.push(`if (typeof $RefreshSig$ === 'function' && (${guard})) {
      $RefreshSig$()(${name}, ${JSON.stringify(hooks.join('|'))}, ${forceReset}, () => [${[...customHooks].join(',')}]);
    }`)
  }
  let result = source
  for (const edit of edits.toSorted((left, right) => right.start - left.start))
    result = result.slice(0, edit.start) + edit.value + result.slice(edit.end)
  return `${result}\n;${defaultBinding ? `export default ${defaultBinding};` : ''}\n${signatureRegistrations.join('\n')}\n${registrations.join('\n')}`
}
