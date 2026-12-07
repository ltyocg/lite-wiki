import type { Resource, ResourceBundle, ResourceQuery, StoreItem, StorePersistence, StoreReader } from './resources.ts'

export interface InternalStoreAccess {
  readonly items: readonly StoreItem[]
  getResourceRaw(id: string): Resource | null
  listBundlesRaw(): readonly ResourceBundle[]
  listResourcesRaw(query?: ResourceQuery): readonly Resource[]
}

const storeAccess = new WeakMap<object, InternalStoreAccess>()

export function registerInternalStore(store: object, access: InternalStoreAccess): void {
  storeAccess.set(store, access)
}

export function readStoreItemsRaw(store: StorePersistence): readonly StoreItem[] {
  return storeAccess.get(store)?.items ?? store.exportItems()
}

export function getStoreResourceRaw(store: StoreReader, id: string): Resource | null {
  const access = storeAccess.get(store)
  return access ? access.getResourceRaw(id) : store.getResource(id)
}

export function listStoreResourcesRaw(store: StoreReader, query?: ResourceQuery): readonly Resource[] {
  const access = storeAccess.get(store)
  return access ? access.listResourcesRaw(query) : store.listResources(query)
}

export function listStoreBundlesRaw(store: StoreReader): readonly ResourceBundle[] {
  const access = storeAccess.get(store)
  return access ? access.listBundlesRaw() : store.listBundles()
}
