import type {
  ResourceChange,
  ResourceContent,
  ResourceEvent,
  ResourceId,
  ResourceListener,
  ResourceMetadata,
  ResourcePersistence,
  ResourceQuery,
  ResourceRecord,
  ResourceSource,
  ResourceStore,
  ResourceWrite,
  TransactionResult,
} from '../../kernel/resources/index.ts'

export type {
  ResourceChange,
  ResourceContent,
  ResourceEvent,
  ResourceFields,
  ResourceId,
  ResourceListener,
  ResourceMetadata,
  ResourceOrigin,
  ResourcePersistence,
  ResourceQuery,
  ResourceRecord,
  ResourceSource,
  ResourceStore,
  ResourceWrite,
  TransactionResult,
} from '../../kernel/resources/index.ts'

const resourceChangeEventType = 'resource-change'
const persistencePriority: ResourcePersistence[] = ['ephemeral', 'document', 'seed']

type StoredRecordMap = Map<ResourcePersistence, ResourceRecord>

type PendingChange = {
  id: ResourceId
  previous?: ResourceMetadata
  next?: ResourceMetadata
}

export class MemoryResourceStore implements ResourceStore {
  #records = new Map<ResourceId, StoredRecordMap>()
  #metadata = new Map<ResourceId, ResourceMetadata>()
  #events = new EventTarget()
  #transactionDepth = 0
  #transactionChanges = new Map<ResourceId, PendingChange>()

  constructor(records: readonly ResourceRecord[] = []) {
    for (const record of records) this.#storeInitialRecord(record)
    for (const [id, variants] of this.#records) {
      if (id.startsWith('$:/') && variants.has('document') && !variants.has('seed')) {
        throw new Error(`框架保留资源的用户记录缺少可覆盖的 seed：${id}`)
      }
    }
  }

  delete(id: ResourceId): ResourceChange[] {
    assertResourceId(id)
    const variants = this.#records.get(id)
    if (!variants) return []

    const persistence = variants.has('ephemeral') ? 'ephemeral' : 'document'
    if (!variants.has(persistence)) {
      if (variants.has('seed')) throw new Error(`基线资源不可直接删除：${id}`)
      return []
    }

    const previous = this.#readMetadata(id)
    variants.delete(persistence)
    if (variants.size === 0) this.#records.delete(id)
    this.#refreshMetadata(id)
    const next = this.#readMetadata(id)
    const change = this.#commitEffectiveChange(id, previous, next)
    return change ? [change] : []
  }

  list(query?: ResourceQuery): ResourceMetadata[] {
    return [...this.#metadata.values()]
      .filter((metadata) => matchesResourceQuery(metadata, query))
      .sort((left, right) => left.id.localeCompare(right.id))
      .map(cloneResourceMetadata)
  }

  readRecords(query?: ResourceQuery): ResourceRecord[] {
    return [...this.#metadata.values()]
      .filter((metadata) => matchesResourceQuery(metadata, query))
      .sort((left, right) => left.id.localeCompare(right.id))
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
    const persistence = write.persistence ?? 'document'
    const variants = this.#records.get(id)
    if (id.startsWith('$:/') && persistence === 'document' && !variants?.has('seed')) {
      throw new Error(`普通用户不能新建框架保留资源：${id}`)
    }

    const previous = this.#readMetadata(id)
    const record: ResourceRecord = {
      id,
      content: structuredClone(write.content),
      fields: structuredClone(write.fields ?? {}),
      origin: persistence === 'ephemeral' ? { kind: 'runtime', id: 'resource-store' } : { kind: 'user' },
      persistence,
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
    const effectivePersistence = this.#readEffectiveRecord(id)?.persistence
    return [...variants.entries()]
      .sort(([left], [right]) => persistencePriority.indexOf(left) - persistencePriority.indexOf(right))
      .map(([persistence, record]) => ({
        effective: persistence === effectivePersistence,
        record: cloneResourceRecord(record),
      }))
  }

  hasOverride(id: ResourceId): boolean {
    assertResourceId(id)
    const variants = this.#records.get(id)
    return Boolean(variants?.has('document') && variants.has('seed'))
  }

  exportRecords(): ResourceRecord[] {
    return [...this.#records.values()]
      .flatMap((variants) => [...variants.values()])
      .filter((record) => record.persistence !== 'ephemeral')
      .sort((left, right) => left.id.localeCompare(right.id) || left.persistence.localeCompare(right.persistence))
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
    const variants = this.#records.get(record.id) ?? new Map<ResourcePersistence, ResourceRecord>()
    if (variants.has(record.persistence)) {
      throw new Error(`资源记录重复：${record.id} (${record.persistence})`)
    }
    variants.set(record.persistence, cloneResourceRecord(record))
    this.#records.set(record.id, variants)
    this.#refreshMetadata(record.id)
  }

  #storeRecord(record: ResourceRecord): void {
    const variants = this.#records.get(record.id) ?? new Map<ResourcePersistence, ResourceRecord>()
    variants.set(record.persistence, cloneResourceRecord(record))
    this.#records.set(record.id, variants)
    this.#refreshMetadata(record.id)
  }

  #readEffectiveRecord(id: ResourceId): ResourceRecord | null {
    const variants = this.#records.get(id)
    if (!variants) return null
    for (const persistence of persistencePriority) {
      const record = variants.get(persistence)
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
    persistence: 'document',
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
    persistence: record.persistence,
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
      type: previous.persistence === 'document' && next.persistence === 'seed' ? 'reveal' : 'update',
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
    cloned.set(
      id,
      new Map([...variants.entries()].map(([persistence, record]) => [persistence, cloneResourceRecord(record)])),
    )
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
  if (query.persistence && metadata.persistence !== query.persistence) return false
  return true
}
