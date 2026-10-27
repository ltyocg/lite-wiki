import { assertPluginId } from './plugins.ts'

/** 资源的规范化身份；它是一个不透明字符串，`/` 不自动表示目录。 */
export type ResourceId = string

/** 资源内容的统一表示；文本资源保留字符串，二进制资源保留字节。 */
export type ResourceContent =
  | {
      /** 文本内容使用 MIME 类型描述编码和语义。 */
      kind: 'text'
      mimeType: string
      text: string
    }
  | {
      /** 二进制内容由调用方负责保证字节数组的语义。 */
      kind: 'binary'
      mimeType: string
      bytes: Uint8Array
    }

/** 资源的可扩展字段；领域插件可以在其中保存自己的元数据。 */
export interface ResourceFields {
  readonly [key: string]: unknown
}
/** 资源的来源；来源不决定 Store 层级或是否可覆盖。 */
export type ResourceOrigin =
  | { kind: 'core'; id: string }
  | { kind: 'plugin'; id: string; version: string }
  | { kind: 'dependency'; specifier: string; version?: string }
  | { kind: 'bundled'; id: string }
  | { kind: 'user' }
  | { kind: 'runtime'; id: string }

/** 资源所在的覆盖层，同时决定 bundled/document/ephemeral effective view 的优先级。 */
export type ResourceLayer = 'bundled' | 'document' | 'ephemeral'

/** Resource Store 中保存的完整资源记录。 */
export interface ResourceRecord {
  /** 资源的规范化身份。 */
  id: ResourceId
  /** 资源的实际内容。 */
  content: ResourceContent
  /** 资源的领域字段。 */
  fields: ResourceFields
  /** 资源的来源。 */
  origin: ResourceOrigin
  /** 资源所在的覆盖层。 */
  layer: ResourceLayer
  /** 资源首次创建时间。 */
  createdAt?: string
  /** 资源最近一次更新的时间。 */
  updatedAt?: string
}

/** 生成插件框架资源的保留 ResourceId。 */
export function createPluginResourcePath(pluginId: string, relativePath: string): string {
  assertPluginId(pluginId)

  const normalizedPath = relativePath.replaceAll('\\', '/').replace(/^\/+/, '')
  if (normalizedPath === '' || normalizedPath.includes('?') || normalizedPath.includes('#')) {
    throw new Error(`插件资源相对路径格式非法：${relativePath}`)
  }

  const segments: string[] = []
  for (const segment of normalizedPath.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) throw new Error(`插件资源相对路径格式非法：${relativePath}`)
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  if (segments.length === 0) throw new Error(`插件资源相对路径格式非法：${relativePath}`)

  return `$:/plugins/${pluginId}/${segments.join('/')}`
}

/** 写入资源时可提供的内容和元数据。 */
export interface ResourceWrite {
  content: ResourceContent
  fields?: ResourceFields
  layer?: Exclude<ResourceLayer, 'bundled'>
  createdAt?: string
  updatedAt?: string
}

/** Resource Store 对外暴露的有效资源索引信息。 */
export interface ResourceMetadata {
  id: ResourceId
  fields: ResourceFields
  byteLength: number
  createdAt?: string
  contentKind: ResourceContent['kind']
  mimeType: string
  overridden: boolean
  origin: ResourceOrigin
  layer: ResourceLayer
  updatedAt?: string
}

/** 资源查询条件；未提供的字段不参与过滤。 */
export interface ResourceQuery {
  ids?: readonly ResourceId[]
  mimeType?: string
  prefix?: string
  resourceType?: string
  originKind?: ResourceOrigin['kind']
  layer?: ResourceLayer
}

/** 一项资源变化；变化只描述 effective view。 */
export interface ResourceChange {
  id: ResourceId
  next?: ResourceMetadata
  previous?: ResourceMetadata
  type: 'create' | 'delete' | 'update' | 'reveal'
}

/** 一批资源变化的实时通知。 */
export interface ResourceEvent {
  changes: readonly ResourceChange[]
}

export type ResourceListener = (event: ResourceEvent) => void

/** 某个资源身份下的 bundled、document 和 ephemeral 来源记录。 */
export interface ResourceSource {
  record: ResourceRecord
  effective: boolean
}

/** 一次事务执行的返回值和 effective view 变化。 */
export interface TransactionResult<T> {
  value: T
  changes: readonly ResourceChange[]
}

/** Resource Store 的查询、写入、事务和订阅契约。 */
export interface ResourceStore {
  delete(id: ResourceId): ResourceChange[]
  list(query?: ResourceQuery): ResourceMetadata[]
  readRecords(query?: ResourceQuery): ResourceRecord[]
  read(id: ResourceId): ResourceRecord | null
  stat(id: ResourceId): ResourceMetadata | null
  write(id: ResourceId, write: ResourceWrite): ResourceChange[]
  subscribe(query: ResourceQuery, listener: ResourceListener, options?: { signal?: AbortSignal }): void
  readSources(id: ResourceId): ResourceSource[]
  hasOverride(id: ResourceId): boolean
  exportRecords(): ResourceRecord[]
  transaction<T>(callback: (store: ResourceStore) => T): TransactionResult<T>
}

const resourceChangeEventType = 'resource-change'
const layerPriority: ResourceLayer[] = ['ephemeral', 'document', 'bundled']

type StoredRecordMap = Map<ResourceLayer, ResourceRecord>

type PendingChange = {
  id: ResourceId
  previous?: ResourceMetadata
  next?: ResourceMetadata
}

/** Resource Store 的内存实现；资源模型、覆盖层和变更通知在此保持同一抽象内。 */
export class MemoryResourceStore implements ResourceStore {
  #records = new Map<ResourceId, StoredRecordMap>()
  #metadata = new Map<ResourceId, ResourceMetadata>()
  #events = new EventTarget()
  #transactionDepth = 0
  #transactionChanges = new Map<ResourceId, PendingChange>()

  constructor(records: readonly ResourceRecord[] = []) {
    for (const record of records) this.#storeInitialRecord(record)
    for (const [id, variants] of this.#records) {
      if (id.startsWith('$:/') && variants.has('document') && !variants.has('bundled')) {
        throw new Error(`框架保留资源的用户记录缺少可覆盖的 bundled 记录：${id}`)
      }
    }
  }

  delete(id: ResourceId): ResourceChange[] {
    assertResourceId(id)
    const variants = this.#records.get(id)
    if (!variants) return []

    const layer = variants.has('ephemeral') ? 'ephemeral' : 'document'
    if (!variants.has(layer)) {
      if (variants.has('bundled')) throw new Error(`基础资源不可直接删除：${id}`)
      return []
    }

    const previous = this.#readMetadata(id)
    variants.delete(layer)
    if (variants.size === 0) this.#records.delete(id)
    this.#refreshMetadata(id)
    const next = this.#readMetadata(id)
    const change = this.#commitEffectiveChange(id, previous, next)
    return change ? [change] : []
  }

  list(query?: ResourceQuery): ResourceMetadata[] {
    return [...this.#metadata.values()]
      .filter((metadata) => matchesResourceQuery(metadata, query))
      .toSorted((left, right) => left.id.localeCompare(right.id))
      .map(cloneResourceMetadata)
  }

  readRecords(query?: ResourceQuery): ResourceRecord[] {
    return [...this.#metadata.values()]
      .filter((metadata) => matchesResourceQuery(metadata, query))
      .toSorted((left, right) => left.id.localeCompare(right.id))
      .flatMap((metadata) => {
        const record = this.#readEffectiveRecord(metadata.id)
        return record ? [cloneResourceRecord(record)] : []
      })
  }

  read(id: ResourceId): ResourceRecord | null {
    assertResourceId(id)
    const record = this.#readEffectiveRecord(id)
    return record ? cloneResourceRecord(record) : null
  }

  stat(id: ResourceId): ResourceMetadata | null {
    assertResourceId(id)
    return this.#readMetadata(id)
  }

  write(id: ResourceId, write: ResourceWrite): ResourceChange[] {
    assertResourceId(id)
    const layer = write.layer ?? 'document'
    const variants = this.#records.get(id)
    if (id.startsWith('$:/') && layer === 'document' && !variants?.has('bundled')) {
      throw new Error(`普通用户不能新建框架保留资源：${id}`)
    }

    const previous = this.#readMetadata(id)
    const record: ResourceRecord = {
      id,
      content: structuredClone(write.content),
      fields: structuredClone(write.fields ?? {}),
      origin: layer === 'ephemeral' ? { kind: 'runtime', id: 'resource-store' } : { kind: 'user' },
      layer,
      createdAt: write.createdAt ?? this.#readEffectiveRecord(id)?.createdAt,
      updatedAt: write.updatedAt,
    }
    this.#storeRecord(record)
    const next = this.#readMetadata(id)
    const change = this.#commitEffectiveChange(id, previous, next)
    return change ? [change] : []
  }

  subscribe(query: ResourceQuery, listener: ResourceListener, options?: { signal?: AbortSignal }): void {
    this.#events.addEventListener(
      resourceChangeEventType,
      (event) => {
        const resourceEvent = (event as CustomEvent<ResourceEvent>).detail
        const changes = resourceEvent.changes.filter((change) => {
          return (
            (change.previous ? matchesResourceQuery(change.previous, query) : false) ||
            (change.next ? matchesResourceQuery(change.next, query) : false)
          )
        })
        if (changes.length > 0) listener({ changes })
      },
      options,
    )
  }

  readSources(id: ResourceId): ResourceSource[] {
    assertResourceId(id)
    const variants = this.#records.get(id)
    if (!variants) return []
    const effectiveLayer = this.#readEffectiveRecord(id)?.layer
    return [...variants.entries()]
      .toSorted(([left], [right]) => layerPriority.indexOf(left) - layerPriority.indexOf(right))
      .map(([layer, record]) => ({
        effective: layer === effectiveLayer,
        record: cloneResourceRecord(record),
      }))
  }

  hasOverride(id: ResourceId): boolean {
    assertResourceId(id)
    const variants = this.#records.get(id)
    return Boolean(variants?.has('document') && variants.has('bundled'))
  }

  exportRecords(): ResourceRecord[] {
    return [...this.#records.values()]
      .flatMap((variants) => [...variants.values()])
      .filter((record) => record.layer !== 'ephemeral')
      .toSorted((left, right) => left.id.localeCompare(right.id) || left.layer.localeCompare(right.layer))
      .map(cloneResourceRecord)
  }

  transaction<T>(callback: (store: ResourceStore) => T): TransactionResult<T> {
    const isRootTransaction = this.#transactionDepth === 0
    const snapshot = isRootTransaction ? cloneRecordMap(this.#records) : null
    if (isRootTransaction) this.#transactionChanges.clear()
    this.#transactionDepth += 1

    try {
      const value = callback(this)
      this.#transactionDepth -= 1
      const changes = isRootTransaction ? this.#flushTransactionChanges() : []
      return { changes, value }
    } catch (error) {
      this.#transactionDepth -= 1
      if (isRootTransaction && snapshot) {
        this.#records = snapshot
        this.#rebuildMetadata()
        this.#transactionChanges.clear()
      }
      throw error
    }
  }

  #storeInitialRecord(record: ResourceRecord): void {
    assertResourceId(record.id)
    const variants = this.#records.get(record.id) ?? new Map<ResourceLayer, ResourceRecord>()
    if (variants.has(record.layer)) {
      throw new Error(`资源记录重复：${record.id} (${record.layer})`)
    }
    variants.set(record.layer, cloneResourceRecord(record))
    this.#records.set(record.id, variants)
    this.#refreshMetadata(record.id)
  }

  #storeRecord(record: ResourceRecord): void {
    const variants = this.#records.get(record.id) ?? new Map<ResourceLayer, ResourceRecord>()
    variants.set(record.layer, cloneResourceRecord(record))
    this.#records.set(record.id, variants)
    this.#refreshMetadata(record.id)
  }

  #readEffectiveRecord(id: ResourceId): ResourceRecord | null {
    const variants = this.#records.get(id)
    if (!variants) return null
    for (const layer of layerPriority) {
      const record = variants.get(layer)
      if (record) return record
    }
    return null
  }

  #readMetadata(id: ResourceId): ResourceMetadata | null {
    const metadata = this.#metadata.get(id)
    return metadata ? cloneResourceMetadata(metadata) : null
  }

  #refreshMetadata(id: ResourceId): void {
    const record = this.#readEffectiveRecord(id)
    if (!record) {
      this.#metadata.delete(id)
      return
    }
    this.#metadata.set(id, createMetadata(record, this.hasOverride(id)))
  }

  #rebuildMetadata(): void {
    this.#metadata.clear()
    for (const id of this.#records.keys()) this.#refreshMetadata(id)
  }

  #commitEffectiveChange(id: ResourceId, previous?: ResourceMetadata | null, next?: ResourceMetadata | null) {
    const change = createEffectiveChange(id, previous ?? undefined, next ?? undefined)
    if (this.#transactionDepth > 0) {
      const pending = this.#transactionChanges.get(id)
      if (pending) {
        pending.next = next ?? undefined
      } else {
        this.#transactionChanges.set(id, {
          id,
          next: next ?? undefined,
          previous: previous ?? undefined,
        })
      }
      return change
    }
    if (change) this.#emit({ changes: [change] })
    return change
  }

  #flushTransactionChanges(): ResourceChange[] {
    const changes = [...this.#transactionChanges.values()]
      .map((pending) => createEffectiveChange(pending.id, pending.previous, pending.next))
      .filter((change): change is ResourceChange => change !== null)
    this.#transactionChanges.clear()
    if (changes.length > 0) this.#emit({ changes })
    return changes
  }

  #emit(event: ResourceEvent): void {
    this.#events.dispatchEvent(new CustomEvent(resourceChangeEventType, { detail: event }))
  }
}

export function createTextResourceRecord(
  id: ResourceId,
  text: string,
  mimeType: string,
  options: Partial<Omit<ResourceRecord, 'id' | 'content'>> = {},
): ResourceRecord {
  return {
    id,
    content: { kind: 'text', mimeType, text },
    fields: {},
    origin: { kind: 'user' },
    layer: 'document',
    ...options,
  }
}

function assertResourceId(id: ResourceId): void {
  if (typeof id !== 'string' || id.length === 0 || /[\r\n]/.test(id)) {
    throw new Error(`资源 ID 非法：${String(id)}`)
  }
}

function createMetadata(record: ResourceRecord, overridden: boolean): ResourceMetadata {
  return {
    id: record.id,
    fields: structuredClone(record.fields),
    byteLength: getByteLength(record.content),
    createdAt: record.createdAt,
    contentKind: record.content.kind,
    mimeType: record.content.mimeType,
    overridden,
    origin: structuredClone(record.origin),
    layer: record.layer,
    updatedAt: record.updatedAt,
  }
}

function createEffectiveChange(
  id: ResourceId,
  previous?: ResourceMetadata,
  next?: ResourceMetadata,
): ResourceChange | null {
  if (!previous && !next) return null
  if (!previous && next) return { id, next, type: 'create' }
  if (previous && !next) return { id, previous, type: 'delete' }
  if (previous && next) {
    return {
      id,
      next,
      previous,
      type: previous.layer === 'document' && next.layer === 'bundled' ? 'reveal' : 'update',
    }
  }
  return null
}

function cloneResourceRecord(record: ResourceRecord): ResourceRecord {
  return structuredClone(record)
}

function cloneResourceMetadata(metadata: ResourceMetadata): ResourceMetadata {
  return structuredClone(metadata)
}

function cloneRecordMap(source: Map<ResourceId, StoredRecordMap>): Map<ResourceId, StoredRecordMap> {
  const cloned = new Map<ResourceId, StoredRecordMap>()
  for (const [id, variants] of source) {
    cloned.set(id, new Map([...variants.entries()].map(([layer, record]) => [layer, cloneResourceRecord(record)])))
  }
  return cloned
}

function getByteLength(content: ResourceContent): number {
  return content.kind === 'text' ? new TextEncoder().encode(content.text).byteLength : content.bytes.byteLength
}

function matchesResourceQuery(metadata: ResourceMetadata, query?: ResourceQuery): boolean {
  if (!query) return true
  if (query.ids && !query.ids.includes(metadata.id)) return false
  if (query.mimeType && metadata.mimeType !== query.mimeType) return false
  if (query.prefix && !metadata.id.startsWith(query.prefix)) return false
  if (query.resourceType && metadata.fields.resourceType !== query.resourceType) return false
  if (query.originKind && metadata.origin.kind !== query.originKind) return false
  if (query.layer && metadata.layer !== query.layer) return false
  return true
}
