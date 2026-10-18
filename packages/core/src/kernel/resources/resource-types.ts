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
  | { kind: 'seed'; id: string }
  | { kind: 'user' }
  | { kind: 'runtime'; id: string }

/** 资源的持久化策略，同时用于 seed/user effective view 的优先级。 */
export type ResourcePersistence = 'seed' | 'document' | 'ephemeral'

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
  /** 资源的保存策略。 */
  persistence: ResourcePersistence
  /** 资源首次创建时间。 */
  createdAt?: string
  /** 资源最近一次更新的时间。 */
  updatedAt?: string
}

/** 写入资源时可提供的内容和元数据。 */
export interface ResourceWrite {
  content: ResourceContent
  fields?: ResourceFields
  persistence?: Exclude<ResourcePersistence, 'seed'>
  createdAt?: string
  updatedAt?: string
}

/** Resource Store 对外暴露的有效资源索引信息。 */
export interface ResourceMetadata {
  /** 资源的规范化身份。 */
  id: ResourceId
  /** 资源的领域字段。 */
  fields: ResourceFields
  /** 内容按字节计算的大小。 */
  byteLength: number
  /** 资源创建时间。 */
  createdAt?: string
  /** 内容表示的类别。 */
  contentKind: ResourceContent['kind']
  /** 内容的 MIME 类型。 */
  mimeType: string
  /** 当前有效记录是否覆盖了 seed 记录。 */
  overridden: boolean
  /** 当前有效记录的来源。 */
  origin: ResourceOrigin
  /** 当前有效记录的持久化策略。 */
  persistence: ResourcePersistence
  /** 资源更新时间。 */
  updatedAt?: string
}

/** 资源查询条件；未提供的字段不参与过滤。 */
export interface ResourceQuery {
  /** 仅匹配这些资源身份。 */
  ids?: readonly ResourceId[]
  /** 按 MIME 类型精确过滤。 */
  mimeType?: string
  /** 匹配以指定字符串开头的资源身份；它不是目录语义。 */
  prefix?: string
  /** 按领域资源类型过滤。 */
  resourceType?: string
  /** 按来源类型过滤。 */
  originKind?: ResourceOrigin['kind']
  /** 按持久化策略过滤。 */
  persistence?: ResourcePersistence
}

/** 一项资源变化；变化只描述 effective view。 */
export interface ResourceChange {
  /** 发生变化的资源身份。 */
  id: ResourceId
  /** 创建或更新后的有效元数据。 */
  next?: ResourceMetadata
  /** 更新或删除前的有效元数据。 */
  previous?: ResourceMetadata
  /** 删除 override 后重新露出 seed 时使用 reveal。 */
  type: 'create' | 'delete' | 'update' | 'reveal'
}

/** 一批资源变化的实时通知。 */
export interface ResourceEvent {
  /** 本次提交影响的资源变化列表。 */
  changes: readonly ResourceChange[]
}

/** Resource Store 变化订阅者。 */
export type ResourceListener = (event: ResourceEvent) => void

/** 某个资源身份下的 seed、user 和 ephemeral 来源记录。 */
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
  /** 删除 user/document 或 ephemeral 记录；seed 记录不能被普通删除。 */
  delete(id: ResourceId): ResourceChange[]
  /** 列出满足查询条件的 effective 资源元数据。 */
  list(query?: ResourceQuery): ResourceMetadata[]
  /** 批量读取满足查询条件的 effective 资源记录；调用方获得的是隔离副本。 */
  readRecords(query?: ResourceQuery): ResourceRecord[]
  /** 读取 effective 资源记录；资源不存在时返回 null。 */
  read(id: ResourceId): ResourceRecord | null
  /** 获取 effective 资源的元数据；资源不存在时返回 null。 */
  stat(id: ResourceId): ResourceMetadata | null
  /** 写入 user/document 或 ephemeral 记录。 */
  write(id: ResourceId, write: ResourceWrite): ResourceChange[]
  /** 订阅当前 Store 语义下匹配查询的变化，signal 终止时自动解除订阅。 */
  subscribe(query: ResourceQuery, listener: ResourceListener, options?: { signal?: AbortSignal }): void
  /** 查看某个身份下的所有来源记录；普通领域逻辑通常不需要调用。 */
  readSources(id: ResourceId): ResourceSource[]
  /** 判断当前有效记录是否来自 user/document override。 */
  hasOverride(id: ResourceId): boolean
  /** 导出 seed 和 document 记录；ephemeral 记录不会进入持久化快照。 */
  exportRecords(): ResourceRecord[]
  /** 将多次写入合并为一次 effective change 事件。 */
  transaction<T>(callback: (store: ResourceStore) => T): TransactionResult<T>
}
