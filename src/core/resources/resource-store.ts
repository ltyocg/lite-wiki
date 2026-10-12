import {parseResourceUri, type ResourceAddress, type ResourceKind} from './resource-address.ts'

export type ResourceContent =
  | {
      kind: 'text'
      mimeType: string
      text: string
    }
  | {
      kind: 'binary'
      mimeType: string
      bytes: Uint8Array
    }

export type ResourceAttributes = Readonly<Record<string, unknown>>

export type ResourceRecord = {
  address: string | ResourceAddress
  content: ResourceContent
  attributes?: ResourceAttributes
  createdAt?: string
  updatedAt?: string
}

export type ResourceMetadata = {
  address: ResourceAddress
  attributes: ResourceAttributes
  byteLength: number
  createdAt?: string
  kind: ResourceContent['kind']
  mimeType: string
  readonly: boolean
  revision: number
  updatedAt?: string
}

export type ResourceQuery = {
  kind?: ResourceKind
  paths?: readonly string[]
  prefix?: string
}

export type ResourceChange = {
  address: ResourceAddress
  next?: ResourceMetadata
  previous?: ResourceMetadata
  type: 'create' | 'delete' | 'rename' | 'update'
}

export type ResourceEvent = {
  changes: readonly ResourceChange[]
  layer: string
  revision: number
}

export type ResourceListener = (event: ResourceEvent) => void

export type ResourceSnapshot = {
  entries: ResourceRecord[]
  revision: number
}

export type ResourceResolution = {
  address: ResourceAddress
  exists: boolean
  layer: string | null
}

export type ResourceTransaction = {
  delete(address: string | ResourceAddress): void
  rename(from: string | ResourceAddress, to: string | ResourceAddress): void
  write(address: string | ResourceAddress, content: ResourceContent, metadata?: ResourceRecordMetadata): void
}

export type ResourceRecordMetadata = Pick<ResourceRecord, 'attributes' | 'createdAt' | 'updatedAt'>

export type ResourceStore = {
  list(query?: ResourceQuery): ResourceMetadata[]
  read(address: string | ResourceAddress): ResourceContent | null
  resolve(reference: string): ResourceResolution | null
  snapshot(): ResourceSnapshot
  stat(address: string | ResourceAddress): ResourceMetadata | null
  subscribe(query: ResourceQuery, listener: ResourceListener): () => void
  transaction<T>(callback: (transaction: ResourceTransaction) => T | Promise<T>): Promise<CommitResult<T>>
}

export type CommitResult<T = void> = {
  changes: ResourceChange[]
  revision: number
  value: T
}

type StoredResource = {
  address: ResourceAddress
  attributes: ResourceAttributes
  content: ResourceContent
  createdAt?: string
  updatedAt?: string
}

type ResourceOperation =
  | {
      address: ResourceAddress
      content: ResourceContent
      metadata: ResourceRecordMetadata
      type: 'write'
    }
  | {
      address: ResourceAddress
      type: 'delete'
    }
  | {
      from: ResourceAddress
      to: ResourceAddress
      type: 'rename'
    }

type InternalResourceStore = ResourceStore & {
  clear(): void
  deleteNow(address: string | ResourceAddress): ResourceChange[]
  getLayerName(): string
  hasTombstone(address: ResourceAddress): boolean
  isReadOnly(): boolean
  writeNow(
    address: string | ResourceAddress,
    content: ResourceContent,
    metadata?: ResourceRecordMetadata,
  ): ResourceChange[]
}

export class MemoryResourceStore implements InternalResourceStore {
  protected readonly records = new Map<string, StoredResource>()
  protected revision = 0
  private readonly layerName: string
  private readonly readOnly: boolean
  private readonly listeners = new Set<{
    listener: ResourceListener
    query: ResourceQuery
  }>()

  constructor(layerName: string, records: readonly ResourceRecord[] = [], readOnly = false) {
    this.layerName = layerName
    this.readOnly = readOnly
    for (const record of records) {
      const stored = toStoredResource(record)
      this.records.set(stored.address.canonicalUri, stored)
    }
  }

  clear(): void {
    if (this.readOnly) throw new Error(`资源层 ${this.layerName} 是只读的。`)
    if (this.records.size === 0) return

    const previous = [...this.records.values()].map((record) => this.createMetadata(record))
    this.records.clear()
    this.revision += 1
    this.emit({
      changes: previous.map((metadata) => ({ address: metadata.address, previous: metadata, type: 'delete' as const })),
      layer: this.layerName,
      revision: this.revision,
    })
  }

  getLayerName(): string {
    return this.layerName
  }

  hasTombstone(_address: ResourceAddress): boolean {
    return false
  }

  isReadOnly(): boolean {
    return this.readOnly
  }

  deleteNow(address: string | ResourceAddress): ResourceChange[] {
    if (this.readOnly) throw new Error(`资源层 ${this.layerName} 是只读的。`)
    return this.commitOperations([{ address: toAddress(address), type: 'delete' }])
  }

  list(query?: ResourceQuery): ResourceMetadata[] {
    return [...this.records.values()]
      .filter((record) => matchesQuery(record.address, query))
      .map((record) => this.createMetadata(record))
      .sort((left, right) => left.address.canonicalUri.localeCompare(right.address.canonicalUri))
  }

  read(address: string | ResourceAddress): ResourceContent | null {
    const parsedAddress = toAddress(address)
    const record = this.records.get(parsedAddress.canonicalUri)
    return record ? cloneContent(record.content) : null
  }

  resolve(reference: string): ResourceResolution | null {
    const address = parseResourceUri(reference)
    if (!address) return null
    return {
      address,
      exists: this.records.has(address.canonicalUri),
      layer: this.records.has(address.canonicalUri) ? this.layerName : null,
    }
  }

  snapshot(): ResourceSnapshot {
    return {
      entries: [...this.records.values()]
        .sort((left, right) => left.address.canonicalUri.localeCompare(right.address.canonicalUri))
        .map((record) => fromStoredResource(record)),
      revision: this.revision,
    }
  }

  stat(address: string | ResourceAddress): ResourceMetadata | null {
    const parsedAddress = toAddress(address)
    const record = this.records.get(parsedAddress.canonicalUri)
    return record ? this.createMetadata(record) : null
  }

  writeNow(
    address: string | ResourceAddress,
    content: ResourceContent,
    metadata: ResourceRecordMetadata = {},
  ): ResourceChange[] {
    if (this.readOnly) throw new Error(`资源层 ${this.layerName} 是只读的。`)
    return this.commitOperations([
      {
        address: toAddress(address),
        content: cloneContent(content),
        metadata,
        type: 'write',
      },
    ])
  }

  subscribe(query: ResourceQuery, listener: ResourceListener): () => void {
    const entry = { listener, query }
    this.listeners.add(entry)
    return () => this.listeners.delete(entry)
  }

  async transaction<T>(callback: (transaction: ResourceTransaction) => T | Promise<T>): Promise<CommitResult<T>> {
    if (this.readOnly) throw new Error(`资源层 ${this.layerName} 是只读的。`)

    const operations: ResourceOperation[] = []
    const transaction: ResourceTransaction = {
      delete: (address) => operations.push({ address: toAddress(address), type: 'delete' }),
      rename: (from, to) => operations.push({ from: toAddress(from), to: toAddress(to), type: 'rename' }),
      write: (address, content, metadata = {}) =>
        operations.push({ address: toAddress(address), content: cloneContent(content), metadata, type: 'write' }),
    }
    const value = await callback(transaction)
    if (operations.length === 0) return { changes: [], revision: this.revision, value }

    const changes = this.commitOperations(operations)
    if (changes.length > 0) {
      return { changes, revision: this.revision, value }
    }

    return { changes: [], revision: this.revision, value }
  }

  protected commitOperations(operations: readonly ResourceOperation[]): ResourceChange[] {
    const previousRecords = new Map(
      [...this.records.entries()].map(([address, record]) => [address, cloneStoredResource(record)] as const),
    )
    let changes: ResourceChange[]
    try {
      changes = this.applyOperations(operations)
    } catch (error) {
      this.records.clear()
      for (const [address, record] of previousRecords) this.records.set(address, record)
      throw error
    }
    if (changes.length > 0) {
      this.revision += 1
      const revision = this.revision
      const revisedChanges = changes.map((change) => ({
        ...change,
        next: change.next ? { ...change.next, revision } : undefined,
        previous: change.previous ? { ...change.previous, revision: revision - 1 } : undefined,
      }))
      this.emit({ changes: revisedChanges, layer: this.layerName, revision })
      return revisedChanges
    }
    return []
  }

  protected applyOperations(operations: readonly ResourceOperation[]): ResourceChange[] {
    const changes: ResourceChange[] = []
    for (const operation of operations) {
      if (operation.type === 'write') {
        const previousRecord = this.records.get(operation.address.canonicalUri)
        const nextRecord = toStoredResource({
          address: operation.address,
          content: operation.content,
          ...operation.metadata,
          createdAt: operation.metadata.createdAt ?? previousRecord?.createdAt,
        })
        this.records.set(operation.address.canonicalUri, nextRecord)
        changes.push({
          address: operation.address,
          next: this.createMetadata(nextRecord),
          previous: previousRecord ? this.createMetadata(previousRecord) : undefined,
          type: previousRecord ? 'update' : 'create',
        })
        continue
      }

      if (operation.type === 'delete') {
        const previousRecord = this.records.get(operation.address.canonicalUri)
        if (!previousRecord) continue
        this.records.delete(operation.address.canonicalUri)
        changes.push({ address: operation.address, previous: this.createMetadata(previousRecord), type: 'delete' })
        continue
      }

      const previousRecord = this.records.get(operation.from.canonicalUri)
      if (!previousRecord) continue
      const existingTarget = this.records.get(operation.to.canonicalUri)
      if (existingTarget) {
        throw new Error(`资源地址已存在，无法重命名：${operation.to.canonicalUri}`)
      }
      this.records.delete(operation.from.canonicalUri)
      const nextRecord = { ...previousRecord, address: operation.to }
      this.records.set(operation.to.canonicalUri, nextRecord)
      changes.push({
        address: operation.to,
        next: this.createMetadata(nextRecord),
        previous: this.createMetadata(previousRecord),
        type: 'rename',
      })
    }
    return changes
  }

  protected createMetadata(record: StoredResource): ResourceMetadata {
    return {
      address: record.address,
      attributes: record.attributes,
      byteLength: getByteLength(record.content),
      createdAt: record.createdAt,
      kind: record.content.kind,
      mimeType: record.content.mimeType,
      readonly: this.readOnly,
      revision: this.revision,
      updatedAt: record.updatedAt,
    }
  }

  protected emit(event: ResourceEvent): void {
    for (const { listener, query } of this.listeners) {
      if (event.changes.some((change) => matchesQuery(change.address, query))) listener(event)
    }
  }
}

export class DraftOverlayResourceStore extends MemoryResourceStore {
  private readonly tombstones = new Set<string>()

  constructor(layerName = 'drafts', records: readonly ResourceRecord[] = []) {
    super(layerName, records)
  }

  override clear(): void {
    const deletedAddresses = this.getDeletedAddresses()
    super.clear()
    this.tombstones.clear()
    if (deletedAddresses.length > 0) {
      this.revision += 1
      this.emit({
        changes: deletedAddresses.map((address) => ({ address, type: 'update' as const })),
        layer: this.getLayerName(),
        revision: this.revision,
      })
    }
  }

  override hasTombstone(address: ResourceAddress): boolean {
    return this.tombstones.has(address.canonicalUri)
  }

  override read(address: string | ResourceAddress): ResourceContent | null {
    const parsedAddress = toAddress(address)
    if (this.tombstones.has(parsedAddress.canonicalUri)) return null
    return super.read(parsedAddress)
  }

  override resolve(reference: string): ResourceResolution | null {
    const address = parseResourceUri(reference)
    if (!address) return null
    return {
      address,
      exists: !this.tombstones.has(address.canonicalUri) && super.resolve(reference)?.exists === true,
      layer: this.tombstones.has(address.canonicalUri)
        ? null
        : this.records.has(address.canonicalUri)
          ? this.getLayerName()
          : null,
    }
  }

  override stat(address: string | ResourceAddress): ResourceMetadata | null {
    const parsedAddress = toAddress(address)
    if (this.tombstones.has(parsedAddress.canonicalUri)) return null
    return super.stat(parsedAddress)
  }

  getDeletedAddresses(): ResourceAddress[] {
    return [...this.tombstones]
      .map((address) => toAddress(address))
      .sort((left, right) => left.canonicalUri.localeCompare(right.canonicalUri))
  }

  protected override applyOperations(operations: readonly ResourceOperation[]): ResourceChange[] {
    const changes = super.applyOperations(operations)
    for (const operation of operations) {
      if (operation.type === 'delete') {
        this.tombstones.add(operation.address.canonicalUri)
        if (!changes.some((change) => change.address.canonicalUri === operation.address.canonicalUri)) {
          changes.push({ address: operation.address, type: 'delete' })
        }
      } else if (operation.type === 'write') {
        this.tombstones.delete(operation.address.canonicalUri)
      } else {
        this.tombstones.delete(operation.from.canonicalUri)
        this.tombstones.add(operation.from.canonicalUri)
        this.tombstones.delete(operation.to.canonicalUri)
      }
    }
    return changes
  }
}

export type ResourceLayerName = 'system' | 'vendor' | 'workspace' | 'runtime' | 'drafts'

export type ResourceStoreLayers = {
  drafts: DraftOverlayResourceStore
  runtime: MemoryResourceStore
  system: MemoryResourceStore
  vendor: MemoryResourceStore
  workspace: MemoryResourceStore
}

export class CompositeResourceStore implements ResourceStore {
  private revision = 0
  private readonly layersInPriorityOrder: InternalResourceStore[]
  private readonly layers: ResourceStoreLayers

  constructor(layers: ResourceStoreLayers) {
    this.layers = layers
    this.layersInPriorityOrder = [layers.drafts, layers.runtime, layers.workspace, layers.vendor, layers.system]
    for (const layer of this.layersInPriorityOrder) {
      layer.subscribe({}, (event) => {
        this.revision += event.changes.length > 0 ? 1 : 0
      })
    }
  }

  getLayer(name: ResourceLayerName): InternalResourceStore {
    return this.layers[name]
  }

  list(query?: ResourceQuery): ResourceMetadata[] {
    const visible = new Map<string, ResourceMetadata>()
    for (const layer of this.layersInPriorityOrder) {
      for (const metadata of layer.list(query)) {
        if (!visible.has(metadata.address.canonicalUri)) visible.set(metadata.address.canonicalUri, metadata)
      }
    }
    for (const metadata of this.layers.drafts.getDeletedAddresses().map((address) => ({ address }))) {
      visible.delete(metadata.address.canonicalUri)
    }
    return [...visible.values()].sort((left, right) =>
      left.address.canonicalUri.localeCompare(right.address.canonicalUri),
    )
  }

  read(address: string | ResourceAddress): ResourceContent | null {
    const parsedAddress = toAddress(address)
    for (const layer of this.layersInPriorityOrder) {
      if (layer.hasTombstone(parsedAddress)) return null
      const content = layer.read(parsedAddress)
      if (content) return content
    }
    return null
  }

  resolve(reference: string): ResourceResolution | null {
    const address = parseResourceUri(reference)
    if (!address) return null
    for (const layer of this.layersInPriorityOrder) {
      if (layer.hasTombstone(address)) return { address, exists: false, layer: null }
      if (layer.stat(address)) return { address, exists: true, layer: layer.getLayerName() }
    }
    return { address, exists: false, layer: null }
  }

  snapshot(): ResourceSnapshot {
    return {
      entries: this.list().map((metadata) => ({
        address: metadata.address,
        content: this.read(metadata.address) as ResourceContent,
        attributes: metadata.attributes,
        createdAt: metadata.createdAt,
        updatedAt: metadata.updatedAt,
      })),
      revision: this.revision,
    }
  }

  stat(address: string | ResourceAddress): ResourceMetadata | null {
    const parsedAddress = toAddress(address)
    for (const layer of this.layersInPriorityOrder) {
      if (layer.hasTombstone(parsedAddress)) return null
      const metadata = layer.stat(parsedAddress)
      if (metadata) return { ...metadata, revision: this.revision }
    }
    return null
  }

  subscribe(query: ResourceQuery, listener: ResourceListener): () => void {
    const unsubscribers = this.layersInPriorityOrder.map((layer) =>
      layer.subscribe(query, (event) => listener({ ...event, revision: this.revision })),
    )
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
  }

  transaction<T>(callback: (transaction: ResourceTransaction) => T | Promise<T>): Promise<CommitResult<T>> {
    return this.layers.drafts.transaction(callback)
  }

  async commitDrafts(): Promise<CommitResult> {
    const draftSnapshot = this.layers.drafts.snapshot()
    const deletedAddresses = this.layers.drafts.getDeletedAddresses()
    const changes: ResourceChange[] = []
    const operationsByLayer = new Map<ResourceLayerName, ResourceOperation[]>()

    for (const entry of draftSnapshot.entries) {
      const address = toAddress(entry.address)
      const layer = getWritableLayerName(address)
      const operations = operationsByLayer.get(layer) ?? []
      operations.push({
        address,
        content: entry.content,
        metadata: entry,
        type: 'write',
      })
      operationsByLayer.set(layer, operations)
    }
    for (const address of deletedAddresses) {
      const layer = getWritableLayerName(address)
      const operations = operationsByLayer.get(layer) ?? []
      operations.push({ address, type: 'delete' })
      operationsByLayer.set(layer, operations)
    }

    for (const [layerName, operations] of operationsByLayer) {
      const layer = this.layers[layerName]
      const result = await layer.transaction((transaction) => {
        for (const operation of operations) {
          if (operation.type === 'write') transaction.write(operation.address, operation.content, operation.metadata)
          else if (operation.type === 'delete') transaction.delete(operation.address)
        }
      })
      changes.push(...result.changes)
    }

    this.layers.drafts.clear()
    return { changes, revision: this.revision, value: undefined }
  }

  discardDrafts(): void {
    this.layers.drafts.clear()
  }
}

export function createTextResourceRecord(
  address: string | ResourceAddress,
  text: string,
  mimeType: string,
  metadata?: ResourceRecordMetadata,
): ResourceRecord {
  return {
    address,
    content: { kind: 'text', mimeType, text },
    ...metadata,
  }
}

function fromStoredResource(record: StoredResource): ResourceRecord {
  return {
    address: record.address,
    content: cloneContent(record.content),
    attributes: record.attributes,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function cloneStoredResource(record: StoredResource): StoredResource {
  return {
    address: record.address,
    attributes: record.attributes,
    content: cloneContent(record.content),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function getByteLength(content: ResourceContent): number {
  return content.kind === 'text' ? new TextEncoder().encode(content.text).byteLength : content.bytes.byteLength
}

function matchesQuery(address: ResourceAddress, query?: ResourceQuery): boolean {
  if (!query) return true
  if (query.kind && address.kind !== query.kind) return false
  if (query.prefix && !address.canonicalUri.startsWith(query.prefix)) return false
  if (query.paths && !query.paths.includes(address.canonicalUri)) return false
  return true
}

function cloneContent(content: ResourceContent): ResourceContent {
  return content.kind === 'text'
    ? { ...content }
    : {
        ...content,
        bytes: content.bytes.slice(),
      }
}

function getWritableLayerName(address: ResourceAddress): Exclude<ResourceLayerName, 'system' | 'vendor' | 'drafts'> {
  if (address.kind === 'variable') return 'runtime'
  if (address.kind === 'system' && !address.path.startsWith('workspace/')) {
    throw new Error(`系统资源不可写入：${address.canonicalUri}`)
  }
  return 'workspace'
}

function toAddress(value: string | ResourceAddress): ResourceAddress {
  if (typeof value !== 'string') return value
  const address = parseResourceUri(value)
  if (!address) throw new Error(`不是有效的资源地址：${value}`)
  return address
}

function toStoredResource(record: ResourceRecord): StoredResource {
  const address = toAddress(record.address)
  return {
    address,
    attributes: record.attributes ?? {},
    content: cloneContent(record.content),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}
