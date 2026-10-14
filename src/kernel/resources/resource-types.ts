import type { ResourceAddress, ResourceNamespace } from './resource-address.ts'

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

export type ResourceAttributes = Readonly<{
  tags?: readonly string[]
  title?: string
  [key: string]: unknown
}>

export type ResourceRecord = {
  address: string | ResourceAddress
  content: ResourceContent
  attributes?: ResourceAttributes
  createdAt?: string
  updatedAt?: string
}

export type ResourceRecordMetadata = Pick<ResourceRecord, 'attributes' | 'createdAt' | 'updatedAt'>

export type ResourceMetadata = {
  address: ResourceAddress
  attributes: ResourceAttributes
  byteLength: number
  createdAt?: string
  contentKind: ResourceContent['kind']
  mimeType: string
  readonly: boolean
  revision: number
  updatedAt?: string
}

export type ResourceQuery = {
  mimeType?: string
  namespace?: ResourceNamespace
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

export type CommitResult<T = void> = {
  changes: ResourceChange[]
  revision: number
  value: T
}

export type ResourceStore = {
  list(query?: ResourceQuery): ResourceMetadata[]
  read(address: string | ResourceAddress): ResourceContent | null
  resolve(reference: string): ResourceResolution | null
  snapshot(): ResourceSnapshot
  stat(address: string | ResourceAddress): ResourceMetadata | null
  subscribe(query: ResourceQuery, listener: ResourceListener): () => void
  transaction<T>(callback: (transaction: ResourceTransaction) => T | Promise<T>): Promise<CommitResult<T>>
}

export type ResourceLayerName = 'system' | 'vendor' | 'workspace' | 'runtime' | 'drafts'

export type ResourceLayerStore = ResourceStore & {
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

export type DraftResourceLayerStore = ResourceLayerStore & {
  getDeletedAddresses(): ResourceAddress[]
}

export type ResourceStoreLayers = {
  drafts: DraftResourceLayerStore
  runtime: ResourceLayerStore
  system: ResourceLayerStore
  vendor: ResourceLayerStore
  workspace: ResourceLayerStore
}
