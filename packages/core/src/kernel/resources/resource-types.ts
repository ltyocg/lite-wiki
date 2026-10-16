import type { ResourceAddress, ResourceHost } from './resource-address.ts'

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

/** 资源的可扩展元数据；title 是内核约定的通用字段。 */
export interface ResourceAttributes {
  /** 供 UI 展示的资源标题。 */
  readonly title?: string
  /** 插件或领域可以扩展的自定义属性。 */
  readonly [key: string]: unknown
}

/** 可写入 Resource Store 的完整资源记录。 */
export interface ResourceRecord {
  /** 资源地址可以是调用方输入，也可以是已解析的地址对象。 */
  address: string | ResourceAddress
  /** 资源的实际内容。 */
  content: ResourceContent
  /** 资源的领域元数据。 */
  attributes?: ResourceAttributes
  /** 资源首次创建时间。 */
  createdAt?: string
  /** 资源最近一次更新的时间。 */
  updatedAt?: string
}

/** 写入资源时可单独提供的非内容元数据。 */
export type ResourceRecordMetadata = Pick<ResourceRecord, 'attributes' | 'createdAt' | 'updatedAt'>

/** Resource Store 对外暴露的资源索引信息，不包含实际内容。 */
export interface ResourceMetadata {
  /** 已规范化的资源地址。 */
  address: ResourceAddress
  /** 资源的领域元数据。 */
  attributes: ResourceAttributes
  /** 内容按字节计算的大小。 */
  byteLength: number
  /** 资源创建时间。 */
  createdAt?: string
  /** 内容表示的类别。 */
  contentKind: ResourceContent['kind']
  /** 内容的 MIME 类型。 */
  mimeType: string
  /** 当前解析结果是否来自只读层。 */
  readonly: boolean
  /** 产生该元数据的 Store 修订号。 */
  revision: number
  /** 资源更新时间。 */
  updatedAt?: string
}

/** 资源查询条件；未提供的字段不参与过滤。 */
export interface ResourceQuery {
  /** 按 MIME 类型精确过滤。 */
  mimeType?: string
  /** 按资源地址 host 过滤。 */
  host?: ResourceHost
  /** 仅匹配这些逻辑路径。 */
  paths?: readonly string[]
  /** 匹配以指定路径开头的资源。 */
  prefix?: string
}

/** 一项资源变化；next 和 previous 分别表示变化前后的索引信息。 */
export interface ResourceChange {
  /** 发生变化的资源地址。 */
  address: ResourceAddress
  /** 创建或更新后的资源元数据。 */
  next?: ResourceMetadata
  /** 更新或删除前的资源元数据。 */
  previous?: ResourceMetadata
  /** 变化类型；重命名被拆为删除和创建，不作为独立操作。 */
  type: 'create' | 'delete' | 'update'
}

/** 一批资源变化的实时通知。 */
export interface ResourceEvent {
  /** 本次提交影响的资源变化列表。 */
  changes: readonly ResourceChange[]
  /** 产生变化的资源层；它描述存储来源，不等同于地址 host。 */
  layer: string
  /** 该层提交后的单调递增修订号。 */
  revision: number
}

/** Resource Store 变化订阅者。 */
export type ResourceListener = (event: ResourceEvent) => void

/** 可持久化的完整资源状态快照。 */
export interface ResourceSnapshot {
  /** 快照中包含的资源记录。 */
  entries: ResourceRecord[]
  /** 生成快照时的 Store 修订号。 */
  revision: number
}

/** 只负责保存和清除快照的持久化适配器。 */
export interface ResourceSnapshotPersistence {
  /** 清除已经保存的快照。 */
  clear(): Promise<void>
  /** 持久化一份新的快照。 */
  save(snapshot: ResourceSnapshot): Promise<void>
}

/** 将引用解析到地址后返回其存在性和实际命中层。 */
export interface ResourceResolution {
  /** 解析后的规范化资源地址。 */
  address: ResourceAddress
  /** 基础 Store 中是否存在该资源。 */
  exists: boolean
  /** 命中的层；不存在时为 null。 */
  layer: string | null
}

/** Resource Store 的查询、写入和订阅契约。 */
export interface ResourceStore {
  /** 删除资源；只读资源或不允许写入的地址会抛出错误。 */
  delete(address: string | ResourceAddress): ResourceChange[]
  /** 列出满足查询条件的资源元数据。 */
  list(query?: ResourceQuery): ResourceMetadata[]
  /** 读取资源内容；资源不存在时返回 null。 */
  read(address: string | ResourceAddress): ResourceContent | null
  /** 解析绝对或相对资源引用。 */
  resolve(reference: string): ResourceResolution | null
  /** 获取当前 Store 的完整快照。 */
  snapshot(): ResourceSnapshot
  /** 获取单个资源的元数据；资源不存在时返回 null。 */
  stat(address: string | ResourceAddress): ResourceMetadata | null
  /** 写入资源；返回本次操作产生的变化。 */
  write(
    address: string | ResourceAddress,
    content: ResourceContent,
    metadata?: ResourceRecordMetadata,
  ): ResourceChange[]
  /** 订阅匹配查询的变化，signal 终止时自动解除订阅。 */
  subscribe(query: ResourceQuery, listener: ResourceListener, options?: { signal?: AbortSignal }): void
}

/** 在只读 Store 之上提供可写覆盖层的契约。 */
export interface ResourceOverlayStore extends ResourceStore {
  /** 丢弃覆盖层中的所有写入和删除标记。 */
  clear(): void
  /** 在覆盖层中标记资源删除，并返回受影响的变化。 */
  delete(address: string | ResourceAddress): ResourceChange[]
  /** 在覆盖层中写入资源，并返回受影响的变化。 */
  write(
    address: string | ResourceAddress,
    content: ResourceContent,
    metadata?: ResourceRecordMetadata,
  ): ResourceChange[]
}
