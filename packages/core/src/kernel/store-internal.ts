import type {
  Resource,
  ResourceBundle,
  ResourceQuery,
  ResourceStore,
  StoreItem,
  StorePersistence,
  StoreReader
} from './resources.ts'

type PackageEdit<T> = (items: readonly StoreItem[]) => { items?: StoreItem[]; result: T }

export interface InternalStoreAccess {
  readonly items: readonly StoreItem[]
  editPackages<T>(plan: PackageEdit<T>): T
  listBundlesRaw(): readonly ResourceBundle[]
  listResourcesRaw(query?: ResourceQuery): readonly Resource[]
}

const storeAccess = new WeakMap<object, InternalStoreAccess>()

export function registerInternalStore(store: object, access: InternalStoreAccess): void {
  storeAccess.set(store, access)
}

/** 仅包管理器可用：用分离的物理快照同步规划，再由原 Store 验证并提交。 */
export function editStorePackages<T>(store: ResourceStore, plan: PackageEdit<T>): T {
  const access = storeAccess.get(store)
  if (!access) throw new Error('Plugin package manager requires a ResourceStore.')
  return access.editPackages(plan)
}

export function readStoreItemsRaw(store: StorePersistence): readonly StoreItem[] {
  return storeAccess.get(store)?.items ?? store.exportItems()
}

export function listStoreResourcesRaw(store: StoreReader, query?: ResourceQuery): readonly Resource[] {
  const access = storeAccess.get(store)
  return access ? access.listResourcesRaw(query) : store.listResources(query)
}

export function listStoreBundlesRaw(store: StoreReader): readonly ResourceBundle[] {
  const access = storeAccess.get(store)
  return access ? access.listBundlesRaw() : store.listBundles()
}
