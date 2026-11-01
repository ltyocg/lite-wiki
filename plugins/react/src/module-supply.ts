import {
  defineSharedObjectKey,
  getGlobalSharedObjectRegistry,
  runtimeGlobalSymbolDescription
} from '@lite-wiki/runtime'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'

const reactModuleRegistryKeyDescription = 'lite-wiki.react-module-registry'
const reactModuleRegistryKey = defineSharedObjectKey<Record<string, ReactModuleScope>>(
  reactModuleRegistryKeyDescription
)

type ReactModuleScope = {
  jsxRuntime: Record<string, unknown>
  react: Record<string, unknown>
}

export type ReactModuleSupply = {
  reactModuleUrl: string
  jsxRuntimeModuleUrl: string
  dispose(): void
}

let scopeCounter = 0

/** 为预览编译产物创建 react / react/jsx-runtime 的 Blob URL 供给；调用方负责 dispose。 */
export function createReactModuleSupply(): ReactModuleSupply {
  const scopeId = `react-modules-${Date.now().toString(36)}-${scopeCounter}`
  scopeCounter += 1
  getReactModuleRegistry()[scopeId] = { jsxRuntime, react: React }
  const reactModuleUrl = createImportableModuleUrl(
    createRegistryBackedModuleSource(scopeId, 'react', React as unknown as Record<string, unknown>)
  )
  const jsxRuntimeModuleUrl = createImportableModuleUrl(
    createRegistryBackedModuleSource(scopeId, 'jsxRuntime', jsxRuntime as unknown as Record<string, unknown>)
  )
  return {
    reactModuleUrl,
    jsxRuntimeModuleUrl,
    dispose() {
      URL.revokeObjectURL(reactModuleUrl)
      URL.revokeObjectURL(jsxRuntimeModuleUrl)
      delete getReactModuleRegistry()[scopeId]
    }
  }
}

function createImportableModuleUrl(source: string): string {
  return URL.createObjectURL(new Blob([source], { type: 'application/javascript' }))
}

function createRegistryBackedModuleSource(
  scopeId: string,
  registryField: keyof ReactModuleScope,
  exportsObject: Record<string, unknown>
): string {
  const exportNames = Object.keys(exportsObject).filter(isSafeExportName)
  const serializedScopeId = JSON.stringify(scopeId)
  return `const runtime = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})]
const sharedObjects = runtime.getGlobalSharedObjectRegistry()
const registry = sharedObjects.get(${JSON.stringify(reactModuleRegistryKeyDescription)}) ?? {}
const scope = registry[${serializedScopeId}]
if (!scope) throw new Error('未找到 LiteWiki React 模块作用域。')
const exportsObject = scope[${JSON.stringify(registryField)}] ?? {}${
    exportNames.length > 0
      ? `\n${exportNames.map((name) => `export const ${name} = exportsObject[${JSON.stringify(name)}]`).join('\n')}`
      : ''
  }
export default exportsObject`
}

function getReactModuleRegistry(): Record<string, ReactModuleScope> {
  const sharedObjects = getGlobalSharedObjectRegistry()
  const existingRegistry = sharedObjects.get(reactModuleRegistryKey)
  if (existingRegistry) return existingRegistry

  const nextRegistry: Record<string, ReactModuleScope> = {}
  sharedObjects.set(reactModuleRegistryKey, nextRegistry)
  return nextRegistry
}

function isSafeExportName(name: string): boolean {
  return name !== 'default' && name !== '__esModule' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
}
