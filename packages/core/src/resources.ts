import { isTextMimeType } from '@lite-wiki/runtime'
import { assertPluginId } from './plugins.ts'

/** 资源的规范化身份；它是一个不透明字符串，`/` 不自动表示目录。 */
export type ResourceId = string

/** 资源内容的统一表示；mimeType 同时决定 data 的编码方式。 */
export type ResourceContent = {
  /** 内容的 MIME 类型；文本格式（isTextMimeType）的 data 是原文，其余是 base64 编码。 */
  mimeType: string
  /** 文本格式为原文，其余为 base64 编码的字节。 */
  data: string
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
    throw new Error(`Invalid plugin resource relative path: ${relativePath}`)
  }

  const segments: string[] = []
  for (const segment of normalizedPath.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) throw new Error(`Invalid plugin resource relative path: ${relativePath}`)
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  if (segments.length === 0) throw new Error(`Invalid plugin resource relative path: ${relativePath}`)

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
// 数组顺序即覆盖优先级：运行时临时状态 > 用户文档层 > 随应用发布的 bundled 层。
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
    // 构造期校验：导入的记录里不允许出现「没有 bundled 可回退」的保留资源，防止损坏的 HTML 把框架资源置于不可恢复状态。
    for (const [id, variants] of this.#records) {
      if (id.startsWith('$:/') && variants.has('document') && !variants.has('bundled')) {
        throw new Error(`User record for a framework-reserved resource is missing an overridable bundled record: ${id}`)
      }
    }
  }

  delete(id: ResourceId): ResourceChange[] {
    assertResourceId(id)
    const variants = this.#records.get(id)
    if (!variants) return []

    // 删除只作用于用户可写层；优先删 ephemeral，因为它当前遮住了 document 层。
    const layer = variants.has('ephemeral') ? 'ephemeral' : 'document'
    if (!variants.has(layer)) {
      if (variants.has('bundled')) throw new Error(`Bundled resources cannot be deleted directly: ${id}`)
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
    // $:/ 前缀是框架保留地址，用户只能在已有 bundled 记录之上覆盖，防止伪造框架资源。
    if (id.startsWith('$:/') && layer === 'document' && !variants?.has('bundled')) {
      throw new Error(`Regular users cannot create framework-reserved resources: ${id}`)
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
          // previous 和 next 任一命中即通知：资源跨出/跨入查询范围时订阅者也需要感知。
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
    // ephemeral 层是运行时临时状态，导出（生成 HTML）时必须丢弃，否则会把内存态固化成文档。
    return [...this.#records.values()]
      .flatMap((variants) => [...variants.values()])
      .filter((record) => record.layer !== 'ephemeral')
      .toSorted((left, right) => left.id.localeCompare(right.id) || left.layer.localeCompare(right.layer))
      .map(cloneResourceRecord)
  }

  transaction<T>(callback: (store: ResourceStore) => T): TransactionResult<T> {
    // 只有根事务做快照和回滚：嵌套事务的成败由根事务统一决定，避免内层失败触发部分回滚。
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
      throw new Error(`Duplicate resource record: ${record.id} (${record.layer})`)
    }
    variants.set(record.layer, cloneResourceRecord(record))
    this.#records.set(record.id, variants)
    this.#refreshMetadata(record.id)
  }

  #storeRecord(record: ResourceRecord): void {
    // 入库前深拷贝，切断调用方持有的引用，外部修改写入对象不会影响 Store 内部状态。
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
    // 事务内不立即通知，同 id 的连续变化合并成首尾两个状态；回滚或提交时订阅者都不会看到中间态。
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
    content: { mimeType, data: text },
    fields: {},
    origin: { kind: 'user' },
    layer: 'document',
    ...options,
  }
}

function assertResourceId(id: ResourceId): void {
  if (typeof id !== 'string' || id.length === 0 || /[\r\n]/.test(id)) {
    throw new Error(`Invalid resource ID: ${String(id)}`)
  }
}

function createMetadata(record: ResourceRecord, overridden: boolean): ResourceMetadata {
  return {
    id: record.id,
    fields: structuredClone(record.fields),
    byteLength: getByteLength(record.content),
    createdAt: record.createdAt,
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
      // 删除 document 覆盖后 effective 记录回落到 bundled：资源并未消失，而是「露出」底层版本，所以单独用 reveal 类型。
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
  return isTextMimeType(content.mimeType)
    ? new TextEncoder().encode(content.data).byteLength
    : getBase64ByteLength(content.data)
}

/** base64 字符串的解码后字节数；按编码长度推算，避免为了统计而完整解码。 */
function getBase64ByteLength(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return Math.floor((data.length * 3) / 4) - padding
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
