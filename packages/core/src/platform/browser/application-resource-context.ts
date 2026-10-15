import type { CompositeResourceStore } from '../resources/resource-store.ts'

const applicationResourceStoreKey = Symbol.for('lite-wiki.application-resource-store')

export function setApplicationResourceStore(store: CompositeResourceStore): void {
  ;(globalThis as Record<PropertyKey, unknown>)[applicationResourceStoreKey] = store
}

export function getApplicationResourceStore(): CompositeResourceStore {
  const store = (globalThis as Record<PropertyKey, unknown>)[applicationResourceStoreKey]
  if (!store) throw new Error('应用资源 Store 尚未初始化。')
  return store as CompositeResourceStore
}
