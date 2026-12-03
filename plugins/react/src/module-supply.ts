import { defineSharedKey, getSharedSingletons, runtimeGlobalSymbolDescription } from '@lite-wiki/runtime'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'

const reactModuleRegistryKeyDescription = 'lite-wiki.react-module-registry'
const reactModuleRegistryKey = defineSharedKey<Record<string, ReactModuleScope>>(reactModuleRegistryKeyDescription)

type ReactModuleScope = {
  jsxRuntime: Record<string, unknown>
  react: Record<string, unknown>
}

export type ReactModuleSupply = {
  reactModuleUrl: string
  jsxRuntimeModuleUrl: string
}

let scopeCounter = 0

/** 为预览编译产物创建 React Blob URL；信号中止时释放 URL 和注册表条目。 */
export function createReactModuleSupply(signal: AbortSignal): ReactModuleSupply {
  signal.throwIfAborted()
  const scopeId = `react-modules-${Date.now().toString(36)}-${scopeCounter}`
  scopeCounter += 1
  const registry = getReactModuleRegistry()
  const reactModuleUrl = createImportableModuleUrl(
    createRegistryBackedModuleSource(scopeId, 'react', React as unknown as Record<string, unknown>)
  )
  let jsxRuntimeModuleUrl: string
  try {
    jsxRuntimeModuleUrl = createImportableModuleUrl(
      createRegistryBackedModuleSource(scopeId, 'jsxRuntime', jsxRuntime as unknown as Record<string, unknown>)
    )
  } catch (error) {
    URL.revokeObjectURL(reactModuleUrl)
    throw error
  }
  registry[scopeId] = { jsxRuntime, react: React }
  signal.addEventListener(
    'abort',
    () => {
      URL.revokeObjectURL(reactModuleUrl)
      URL.revokeObjectURL(jsxRuntimeModuleUrl)
      delete registry[scopeId]
    },
    { once: true }
  )
  return { reactModuleUrl, jsxRuntimeModuleUrl }
}

function createImportableModuleUrl(source: string): string {
  return URL.createObjectURL(new Blob([source], { type: 'application/javascript' }))
}

function createRegistryBackedModuleSource(
  scopeId: string,
  registryField: keyof ReactModuleScope,
  exportsObject: Record<string, unknown>
): string {
  const exportNames = Object.keys(exportsObject).filter(
    (name) => name !== 'default' && name !== '__esModule' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
  )
  const serializedScopeId = JSON.stringify(scopeId)
  return `const runtime = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})]
const sharedSingletons = runtime.getSharedSingletons()
const registry = sharedSingletons.get(${JSON.stringify(reactModuleRegistryKeyDescription)}) ?? {}
const scope = registry[${serializedScopeId}]
if (!scope) throw new Error('LiteWiki React module scope not found.')
const exportsObject = scope[${JSON.stringify(registryField)}] ?? {}${
    exportNames.length > 0
      ? `\n${exportNames.map((name) => `export const ${name} = exportsObject[${JSON.stringify(name)}]`).join('\n')}`
      : ''
  }
export default exportsObject`
}

function getReactModuleRegistry(): Record<string, ReactModuleScope> {
  const sharedSingletons = getSharedSingletons()
  const existingRegistry = sharedSingletons.get(reactModuleRegistryKey)
  if (existingRegistry) return existingRegistry

  const nextRegistry: Record<string, ReactModuleScope> = {}
  sharedSingletons.set(reactModuleRegistryKey, nextRegistry)
  return nextRegistry
}
