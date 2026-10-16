import {
  parseResourceUri,
  type ResourceAddress,
  type ResourceAttributes,
  type ResourceChange,
  type ResourceContent,
  type ResourceEvent,
  type ResourceListener,
  type ResourceMetadata,
  type ResourceQuery,
  type ResourceRecordMetadata,
  type ResourceResolution,
  type ResourceStore,
} from '../../kernel/resources/index.ts'
import type { ResourceRecord } from '../../kernel/resources/resource-types.ts'

export type {
  ResourceAttributes,
  ResourceChange,
  ResourceContent,
  ResourceEvent,
  ResourceListener,
  ResourceMetadata,
  ResourceQuery,
  ResourceRecordMetadata,
  ResourceResolution,
  ResourceStore,
} from '../../kernel/resources/index.ts'
export type { ResourceRecord } from '../../kernel/resources/resource-types.ts'

type StoredResource = {
  address: ResourceAddress
  attributes: ResourceAttributes
  content: ResourceContent
  createdAt?: string
  updatedAt?: string
}

type ResourceLayerName = 'readonly' | 'persistent' | 'temp'

type ResourceLayerStore = ResourceStore & {
  clear(): void
  delete(address: string | ResourceAddress): ResourceChange[]
  getLayerName(): string
  write(
    address: string | ResourceAddress,
    content: ResourceContent,
    metadata?: ResourceRecordMetadata,
  ): ResourceChange[]
}

type ResourceStoreLayers = {
  persistent: ResourceLayerStore
  temp: ResourceLayerStore
  readonly: ResourceLayerStore
}

const resourceChangeEventType = 'resource-change'
const compositeResourceLayerName = 'composite'

type VisibleResource = {
  layer: string
  metadata: ResourceMetadata
}

export class MemoryResourceStore implements ResourceLayerStore {
  protected readonly records = new Map<string, StoredResource>()
  readonly #layerName: string
  readonly #readOnly: boolean
  #events = new EventTarget()

  constructor(layerName: string, records: readonly ResourceRecord[] = [], readOnly = false) {
    this.#layerName = layerName
    this.#readOnly = readOnly
    for (const record of records) {
      const stored = this.#toStoredResource(record)
      this.records.set(stored.address.canonicalUri, stored)
    }
  }

  clear(): void {
    if (this.#readOnly) throw new Error(`资源层 ${this.#layerName} 是只读的。`)
    if (this.records.size === 0) return

    const previous = [...this.records.values()].map((record) => this.createMetadata(record))
    this.records.clear()
    this.emit({
      changes: previous.map((metadata) => ({ address: metadata.address, previous: metadata, type: 'delete' as const })),
      layer: this.#layerName,
    })
  }

  getLayerName(): string {
    return this.#layerName
  }

  delete(address: string | ResourceAddress): ResourceChange[] {
    if (this.#readOnly) throw new Error(`资源层 ${this.#layerName} 是只读的。`)
    const parsedAddress = toAddress(address)
    const previousRecord = this.records.get(parsedAddress.canonicalUri)
    if (!previousRecord) return []

    this.records.delete(parsedAddress.canonicalUri)
    const changes: ResourceChange[] = [
      {
        address: parsedAddress,
        previous: this.createMetadata(previousRecord),
        type: 'delete',
      },
    ]
    this.emit({ changes, layer: this.#layerName })
    return changes
  }

  list(query?: ResourceQuery): ResourceMetadata[] {
    return [...this.records.values()]
      .filter((record) => matchesResourceQuery(record.address, query, record.content.mimeType))
      .map((record) => this.createMetadata(record))
      .sort((left, right) => left.address.canonicalUri.localeCompare(right.address.canonicalUri))
  }

  read(address: string | ResourceAddress): ResourceContent | null {
    const parsedAddress = toAddress(address)
    const record = this.records.get(parsedAddress.canonicalUri)
    return record ? structuredClone(record.content) : null
  }

  resolve(reference: string): ResourceResolution | null {
    const address = parseResourceUri(reference)
    if (!address) return null
    return {
      address,
      exists: this.records.has(address.canonicalUri),
      layer: this.records.has(address.canonicalUri) ? this.#layerName : null,
    }
  }

  stat(address: string | ResourceAddress): ResourceMetadata | null {
    const parsedAddress = toAddress(address)
    const record = this.records.get(parsedAddress.canonicalUri)
    return record ? this.createMetadata(record) : null
  }

  write(
    address: string | ResourceAddress,
    content: ResourceContent,
    metadata: ResourceRecordMetadata = {},
  ): ResourceChange[] {
    if (this.#readOnly) throw new Error(`资源层 ${this.#layerName} 是只读的。`)
    const parsedAddress = toAddress(address)
    const previousRecord = this.records.get(parsedAddress.canonicalUri)
    const nextRecord = this.#toStoredResource({
      address: parsedAddress,
      content,
      ...metadata,
      createdAt: metadata.createdAt ?? previousRecord?.createdAt,
    })
    this.records.set(parsedAddress.canonicalUri, nextRecord)

    const changes: ResourceChange[] = [
      {
        address: parsedAddress,
        next: this.createMetadata(nextRecord),
        previous: previousRecord ? this.createMetadata(previousRecord) : undefined,
        type: previousRecord ? 'update' : 'create',
      },
    ]
    this.emit({ changes, layer: this.#layerName })
    return changes
  }

  subscribe(query: ResourceQuery, listener: ResourceListener, options?: { signal?: AbortSignal }): void {
    this.#events.addEventListener(
      resourceChangeEventType,
      (event) => {
        const resourceEvent = (event as CustomEvent<ResourceEvent>).detail
        if (
          resourceEvent.changes.some((change) => {
            const metadata = change.next ?? change.previous
            return matchesResourceQuery(change.address, query, metadata?.mimeType)
          })
        ) {
          listener(resourceEvent)
        }
      },
      options,
    )
  }

  protected createMetadata(record: StoredResource): ResourceMetadata {
    return {
      address: cloneResourceAddress(record.address),
      attributes: structuredClone(record.attributes),
      byteLength: this.#getByteLength(record.content),
      createdAt: record.createdAt,
      contentKind: record.content.kind,
      mimeType: record.content.mimeType,
      readonly: this.#readOnly,
      updatedAt: record.updatedAt,
    }
  }

  protected emit(event: ResourceEvent): void {
    this.#events.dispatchEvent(new CustomEvent(resourceChangeEventType, { detail: event }))
  }

  #getByteLength(content: ResourceContent): number {
    return content.kind === 'text' ? new TextEncoder().encode(content.text).byteLength : content.bytes.byteLength
  }

  #toStoredResource(record: ResourceRecord): StoredResource {
    const address = toAddress(record.address)
    return {
      address,
      attributes: structuredClone(record.attributes ?? {}),
      content: structuredClone(record.content),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }
}

export class CompositeResourceStore implements ResourceStore {
  #layersInPriorityOrder: ResourceLayerStore[]
  #layers: ResourceStoreLayers
  #events = new EventTarget()
  #visibleResources = new Map<string, VisibleResource>()

  constructor(layers: ResourceStoreLayers) {
    this.#layers = layers
    this.#layersInPriorityOrder = [layers.temp, layers.persistent, layers.readonly]

    for (const layer of this.#layersInPriorityOrder) {
      for (const metadata of layer.list()) {
        if (!this.#visibleResources.has(metadata.address.canonicalUri)) {
          this.#visibleResources.set(metadata.address.canonicalUri, {
            layer: layer.getLayerName(),
            metadata: cloneResourceMetadata(metadata),
          })
        }
      }
      layer.subscribe({}, (event) => this.#handleLayerEvent(layer, event))
    }
  }

  getLayer(name: ResourceLayerName): ResourceStore {
    return this.#layers[name]
  }

  delete(address: string | ResourceAddress): ResourceChange[] {
    const parsedAddress = toAddress(address)
    return this.#layers[this.#getWritableLayerName(parsedAddress)].delete(parsedAddress)
  }

  write(
    address: string | ResourceAddress,
    content: ResourceContent,
    metadata: ResourceRecordMetadata = {},
  ): ResourceChange[] {
    const parsedAddress = toAddress(address)
    return this.#layers[this.#getWritableLayerName(parsedAddress)].write(parsedAddress, content, metadata)
  }

  list(query?: ResourceQuery): ResourceMetadata[] {
    const visible = new Map<string, ResourceMetadata>()
    for (const layer of this.#layersInPriorityOrder) {
      for (const metadata of layer.list(query)) {
        if (!visible.has(metadata.address.canonicalUri)) visible.set(metadata.address.canonicalUri, metadata)
      }
    }
    return [...visible.values()].sort((left, right) =>
      left.address.canonicalUri.localeCompare(right.address.canonicalUri),
    )
  }

  read(address: string | ResourceAddress): ResourceContent | null {
    const parsedAddress = toAddress(address)
    for (const layer of this.#layersInPriorityOrder) {
      const content = layer.read(parsedAddress)
      if (content) return content
    }
    return null
  }

  resolve(reference: string): ResourceResolution | null {
    const address = parseResourceUri(reference)
    if (!address) return null
    for (const layer of this.#layersInPriorityOrder) {
      if (layer.stat(address)) return { address, exists: true, layer: layer.getLayerName() }
    }
    return { address, exists: false, layer: null }
  }

  stat(address: string | ResourceAddress): ResourceMetadata | null {
    const parsedAddress = toAddress(address)
    for (const layer of this.#layersInPriorityOrder) {
      const metadata = layer.stat(parsedAddress)
      if (metadata) return metadata
    }
    return null
  }

  subscribe(query: ResourceQuery, listener: ResourceListener, options?: { signal?: AbortSignal }): void {
    this.#events.addEventListener(
      resourceChangeEventType,
      (event) => {
        const resourceEvent = (event as CustomEvent<ResourceEvent>).detail
        const changes = resourceEvent.changes.filter((change) => {
          const metadata = change.next ?? change.previous
          return matchesResourceQuery(change.address, query, metadata?.mimeType)
        })
        if (changes.length > 0) listener({ ...resourceEvent, changes })
      },
      options,
    )
  }

  #getWritableLayerName(address: ResourceAddress): Exclude<ResourceLayerName, 'readonly'> {
    if (address.host === 'system' || address.host === 'vendor') {
      throw new Error(`只读资源不可写入：${address.canonicalUri}`)
    }
    return address.host === 'temp' ? 'temp' : 'persistent'
  }

  #handleLayerEvent(sourceLayer: ResourceLayerStore, event: ResourceEvent): void {
    const addresses = new Map<string, ResourceAddress>()
    for (const change of event.changes) addresses.set(change.address.canonicalUri, change.address)

    const changes: ResourceChange[] = []
    const sourceLayerName = sourceLayer.getLayerName()
    for (const address of addresses.values()) {
      const previous = this.#visibleResources.get(address.canonicalUri)
      const next = this.#readVisibleResource(address)
      const sourceWasVisible = previous?.layer === sourceLayerName

      if (!previous && next) {
        changes.push({
          address: cloneResourceAddress(address),
          next: cloneResourceMetadata(next.metadata),
          type: 'create',
        })
      } else if (previous && !next) {
        changes.push({
          address: cloneResourceAddress(address),
          previous: cloneResourceMetadata(previous.metadata),
          type: 'delete',
        })
      } else if (previous && next && (sourceWasVisible || previous.layer !== next.layer)) {
        changes.push({
          address: cloneResourceAddress(address),
          next: cloneResourceMetadata(next.metadata),
          previous: cloneResourceMetadata(previous.metadata),
          type: 'update',
        })
      }

      if (next) this.#visibleResources.set(address.canonicalUri, next)
      else this.#visibleResources.delete(address.canonicalUri)
    }

    if (changes.length > 0) {
      this.#events.dispatchEvent(
        new CustomEvent<ResourceEvent>(resourceChangeEventType, {
          detail: { changes, layer: compositeResourceLayerName },
        }),
      )
    }
  }

  #readVisibleResource(address: ResourceAddress): VisibleResource | null {
    for (const layer of this.#layersInPriorityOrder) {
      const metadata = layer.stat(address)
      if (metadata) return { layer: layer.getLayerName(), metadata }
    }
    return null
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

function toAddress(value: string | ResourceAddress): ResourceAddress {
  if (typeof value !== 'string') return cloneResourceAddress(value)
  const address = parseResourceUri(value)
  if (!address) throw new Error(`不是有效的资源地址：${value}`)
  return address
}

function cloneResourceMetadata(metadata: ResourceMetadata): ResourceMetadata {
  return {
    ...metadata,
    address: cloneResourceAddress(metadata.address),
    attributes: structuredClone(metadata.attributes),
  }
}

function matchesResourceQuery(address: ResourceAddress, query?: ResourceQuery, mimeType?: string): boolean {
  if (!query) return true
  if (query.host && address.host !== query.host) return false
  if (query.prefix && !address.canonicalUri.startsWith(query.prefix)) return false
  if (query.paths && !query.paths.includes(address.canonicalUri)) return false
  if (query.mimeType && mimeType !== query.mimeType) return false
  return true
}

function cloneResourceAddress(address: ResourceAddress): ResourceAddress {
  return {
    canonicalUri: address.canonicalUri,
    host: address.host,
    path: address.path,
  }
}
