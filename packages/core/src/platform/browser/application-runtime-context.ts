import type { ApplicationManifest } from '../../kernel/application-types.ts'
import type { CompositeResourceStore } from '../resources/resource-store.ts'

export type ApplicationRuntimeContext = {
  manifest: ApplicationManifest
  resourceStore: CompositeResourceStore
}

const applicationRuntimeContextKey = Symbol.for('lite-wiki.application-runtime-context')

export function setApplicationRuntimeContext(context: ApplicationRuntimeContext): void {
  ;(globalThis as Record<PropertyKey, unknown>)[applicationRuntimeContextKey] = context
}

export function getApplicationRuntimeContext(): ApplicationRuntimeContext {
  const context = (globalThis as Record<PropertyKey, unknown>)[applicationRuntimeContextKey]
  if (!context) throw new Error('应用 Runtime Context 尚未初始化。')
  return context as ApplicationRuntimeContext
}
