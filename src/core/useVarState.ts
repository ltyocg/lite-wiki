import LiteWiki, {type LiteWikiFile} from '#lite-wiki/runtime'
import {useSyncExternalStore} from 'react'

type UseVarStateOptions<T> = {
  defaultValue: T
  parse?: (text: string) => T
  serialize?: (value: T) => string
}

export function useVarState<T = string>(
  path: string,
  options?: Partial<UseVarStateOptions<T>>,
): [T, (value: T) => void] {
  const parse = options?.parse ?? (defaultParse(path) as (text: string) => T)
  const serialize = options?.serialize ?? ((value: T) => defaultSerialize(path, value))
  const defaultValue = options?.defaultValue ?? (defaultInitialValue(path) as T)

  const value = useSyncExternalStore(
    (onStoreChange) => LiteWiki.watchFile(path, onStoreChange),
    () => readValue(path, parse, defaultValue),
    () => readValue(path, parse, defaultValue),
  )

  return [
    value,
    (nextValue: T) => {
      LiteWiki.writeFile({
        path,
        text: serialize(nextValue),
        type: inferFileType(path),
      } satisfies LiteWikiFile)
    },
  ]
}

function readValue<T>(path: string, parse: (text: string) => T, defaultValue: T): T {
  const text = LiteWiki.getText(path)
  if (text === null) return defaultValue
  return parse(text)
}

function defaultParse(path: string) {
  if (path.endsWith('.json')) {
    return (text: string) => JSON.parse(text) as unknown
  }
  return (text: string) => text
}

function defaultSerialize(path: string, value: unknown): string {
  if (path.endsWith('.json')) {
    return JSON.stringify(value, null, 2)
  }
  return typeof value === 'string' ? value : String(value)
}

function defaultInitialValue(path: string): unknown {
  return path.endsWith('.json') ? null : ''
}

function inferFileType(path: string): string {
  if (path.endsWith('.json')) return 'application/json'
  if (path.endsWith('.md')) return 'text/markdown'
  if (path.endsWith('.txt')) return 'text/plain'
  return 'text/plain'
}
