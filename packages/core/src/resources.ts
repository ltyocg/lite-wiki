/**
 * 资源层：公共契约、ResourceStore 实现和 ResourceSnapshot 工具。
 *
 * 内容顺序：类型契约 → 能力接口 → ResourceStore（唯一有状态的实现）→ 快照工具 → 校验与克隆工具。
 */
import { assertPluginId } from './plugins.ts'

/** 资源的规范化身份；保留前缀表达命名空间，普通路径部分仍按不透明字符串处理。 */
export type ResourceId = string

/** 资源内容的统一表示；mimeType 同时决定 data 的编码方式。 */
export type ResourceContent = {
  /** 内容的 MIME 类型；文本格式（isTextMimeType）的 data 是原文，其余为 base64 编码。 */
  mimeType: string
  /** 文本格式为原文，其余为 base64 编码。 */
  data: string
}

/** 资源的可扩展字段；领域插件可以在其中保存自己的元数据。 */
export interface ResourceFields {
  readonly [key: string]: unknown
}

/** 资源的两个物理来源；shadow 是对原始资源的可编辑覆盖。 */
export type ResourceVariant = 'original' | 'shadow'

/** 资源包的身份和展示元数据。 */
export interface ResourcePackageDescriptor {
  title?: string
  description?: string
  version?: string
  requires?: readonly string[]
  entry?: ResourceId
  visible?: boolean
}

/** 资源本体；不含 variant/editable 物理来源字段，资源包条目和扁平 ResourceRecord 共享这一组字段。 */
export interface ResourceEntry {
  id: ResourceId
  content: ResourceContent
  fields: ResourceFields
  createdAt?: string
  updatedAt?: string
}

/** 快照顶层记录的公共身份；资源记录和资源包记录共享同一个 ResourceId 命名空间。 */
export interface ResourceSnapshotRoot {
  /** 该记录在 store 的 ResourceId 命名空间中的唯一标识；对资源记录就是资源 ID，对包记录就是包 id。 */
  id: ResourceId
  /** 记录来自原始内容，还是对原始内容的可编辑 shadow。 */
  variant: ResourceVariant
  /** original 是否可以直接修改；shadow 始终是可编辑覆盖。 */
  editable: boolean
}

/** 一个物理资源包记录；同一个 package 可以分别保存 original 和 shadow 变体。 */
export interface ResourcePackageRecord extends ResourceSnapshotRoot {
  package: ResourcePackageDescriptor
  entries: readonly ResourceEntry[]
}

/** HTML 和导入导出的权威物理资源快照；顶层资源可以散落存在，也可以归入包。 */
export type ResourceSnapshot = (ResourceRecord | ResourcePackageRecord)[]

/** 运行时 Resource Store 中的扁平逻辑资源记录。 */
export interface ResourceRecord extends ResourceEntry, ResourceSnapshotRoot {}

/** 写入资源时可提供的内容和元数据；时间戳由系统生成，写入目标由 Resource Store 根据 original/shadow 自动决定。 */
export interface ResourceWrite {
  content: ResourceContent
  fields?: ResourceFields
}

/** Resource Store 对外暴露的有效资源索引信息。 */
export interface ResourceMetadata {
  id: ResourceId
  /** effective 记录所在资源包的 id；loose 记录为 undefined。 */
  packageId?: ResourceId
  fields: ResourceFields
  createdAt?: string
  mimeType: string
  /** 是否存在可以被删除以恢复 original 的 shadow。 */
  hasShadow: boolean
  /** 当前 effective 记录来自 original 还是 shadow。 */
  variant: ResourceVariant
  /** 当前 effective 记录是否可以直接修改。 */
  editable: boolean
  updatedAt?: string
}

/** 资源查询条件；未提供的字段不参与过滤。 */
export interface ResourceQuery {
  ids?: readonly ResourceId[]
  packageId?: ResourceId
  mimeType?: string
  prefix?: string
  resourceType?: string
  variant?: ResourceVariant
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

export interface ResourceSubscriptionOptions {
  signal?: AbortSignal
}

/** 某个资源身份下的物理来源记录。 */
export interface ResourceSource {
  package?: ResourcePackageSummary
  record: ResourceRecord
  effective: boolean
}

/** Resource Store 对外暴露的资源包摘要；id 是 ResourcePackageRecord.id。 */
export interface ResourcePackageSummary {
  id: ResourceId
  package: ResourcePackageDescriptor
}

/** 资源包选择结果；与 ResourcePackageSummary 共享相同的包身份结构。 */
export type ResourcePackageSelection = ResourcePackageSummary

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

/** 只读取 effective view 的资源能力；get 按 id 定位，list 按 query 枚举。 */
export interface ResourceReader {
  getRecord(id: ResourceId): ResourceRecord | null
  getMetadata(id: ResourceId): ResourceMetadata | null
  listRecords(query?: ResourceQuery): readonly ResourceRecord[]
  listMetadata(query?: ResourceQuery): readonly ResourceMetadata[]
}

/** 订阅 effective view 变化的能力。 */
export interface ResourceObserver {
  subscribe(query: ResourceQuery, listener: ResourceListener, options?: ResourceSubscriptionOptions): void
}

/** 面向工作区资源的业务读写能力。 */
export interface ResourceWorkspaceStore extends ResourceReader, ResourceObserver {
  delete(id: ResourceId): readonly ResourceChange[]
  write(id: ResourceId, write: ResourceWrite): readonly ResourceChange[]
  setLooseEntries(entries: readonly ResourceEntry[]): readonly ResourceChange[]
}

/** 面向物理资源包读取的 Core 能力。 */
export interface ResourcePackageReader {
  listPackageSummaries(): readonly ResourcePackageSummary[]
  listPackageRecords(id?: ResourceId): readonly ResourcePackageRecord[]
  getSources(id: ResourceId): readonly ResourceSource[]
}

/** 面向物理资源包变更的 Core 能力。 */
export interface ResourcePackageStore extends ResourcePackageReader {
  setPackageEntries(id: ResourceId, entries: readonly ResourceEntry[]): readonly ResourceChange[]
}

/** 面向 HTML/导入导出的持久化快照能力。 */
export interface ResourceSnapshotStore {
  exportPersistentSnapshot(): ResourceSnapshot
}

/** slot 中一份物理记录：完整内容加物理位置。 */
type StoredRecord = {
  /** 完整逻辑记录；variant 与所在 slot 位置一致。 */
  record: ResourceRecord
  /** 所属资源包的 id；undefined 表示 loose 记录。 */
  packageId: ResourceId | undefined
}

/** 每个 ResourceId 最多一份 original 和一份 shadow。 */
type ResourceSlot = {
  original?: StoredRecord
  shadow?: StoredRecord
}

type StoredPackageVariant = {
  editable: boolean
  /** 成员 ResourceId；Set 保留插入顺序，即快照或调用方给出的条目顺序。 */
  entryIds: Set<ResourceId>
}

type StoredPackage = {
  /** 同一包 id 下所有变体共享的包描述；构造时校验一致。 */
  descriptor: ResourcePackageDescriptor
  variants: {
    original?: StoredPackageVariant
    shadow?: StoredPackageVariant
  }
}

const resourceVariants = ['original', 'shadow'] as const

const resourceChangeEventType = 'resource-change'

/**
 * 物理资源包驱动的 Resource Store。
 *
 * 内部只有三份可变状态：
 *
 * - `#slots`：每个 ResourceId 的 original/shadow 物理记录，是资源内容的唯一存储。
 * - `#packages`：资源包描述与各变体的成员关系（entryIds）；包本身不保存条目内容。
 * - `#events`：变更事件派发器。
 *
 * 读取时从 slot 现算 effective 记录（`shadow ?? original`）和元数据，不维护派生缓存；
 * 写入按「校验 → 原地修改 slot 与包成员 → 通知」执行，不克隆整体状态。
 * (id, variant) 的全局唯一性由 slot 直接保证；一个 ResourceId 不会既索引资源又索引资源包。
 */
export class ResourceStore implements ResourceWorkspaceStore, ResourcePackageStore, ResourceSnapshotStore {
  #slots = new Map<ResourceId, ResourceSlot>()
  #packages = new Map<ResourceId, StoredPackage>()
  #events = new EventTarget()

  constructor(snapshot: ResourceSnapshot) {
    assertResourceSnapshot(snapshot)
    for (const root of snapshot) {
      if (isResourcePackageRecord(root)) this.#loadPackageRecord(root)
      else this.#loadLooseRecord(root)
    }

    // shadow 必须有对应 original；它是覆盖关系，不是独立资源来源。
    for (const [id, slot] of this.#slots) {
      if (slot.shadow && !slot.original) {
        throw new Error(`Shadow resource is missing its original record: ${id}`)
      }
    }

    // ResourceId 唯一索引：一个 id 不能既索引资源又索引资源包。
    for (const id of this.#packages.keys()) {
      if (this.#slots.has(id)) throw new Error(`Resource id is occupied by a package: ${id}`)
    }
  }

  delete(id: ResourceId): ResourceChange[] {
    assertResourceId(id)
    const slot = this.#slots.get(id)
    if (!slot) return []

    // shadow 优先删除；删除后 original 会重新成为 effective 内容。
    const variant: ResourceVariant | null = slot.shadow ? 'shadow' : slot.original?.record.editable ? 'original' : null
    if (!variant) throw new Error(`Original resource cannot be deleted directly: ${id}`)

    const previous = this.#readMetadata(id)
    this.#removeRecord(id, variant)
    const change = this.#commitEffectiveChange(id, previous)
    return change ? [change] : []
  }

  write(id: ResourceId, write: ResourceWrite): ResourceChange[] {
    assertResourceId(id)
    const slot = this.#slots.get(id)
    const variant = selectWritableVariant(slot)

    // 一个 id 不能既索引资源又索引资源包。
    if (!slot && this.#packages.has(id)) {
      throw new Error(`Resource id is occupied by a package: ${id}`)
    }

    // 框架保留 id 必须先有 original；普通写入不能伪造系统资源。
    if (id.startsWith('$:/') && !slot?.original) {
      throw new Error(`Regular users cannot create framework-reserved resources: ${id}`)
    }

    const targetVariant: ResourceVariant = variant ?? 'original'
    const stored = slot?.[targetVariant]
    const effective = slot?.shadow ?? slot?.original
    // 时间戳由系统生成：createdAt 跟随资源身份继承，updatedAt 记录本次写入时间。
    const now = new Date().toISOString()
    const record: ResourceRecord = {
      id,
      content: structuredClone(write.content),
      fields: structuredClone(write.fields ?? {}),
      variant: targetVariant,
      editable: true,
      createdAt: stored?.record.createdAt ?? effective?.record.createdAt ?? now,
      updatedAt: now,
    }

    // 包内记录原地替换条目，成员关系不变；包变体必须可编辑。
    const packageId = stored?.packageId
    if (packageId !== undefined) {
      const packageVariant = this.#packages.get(packageId)?.variants[targetVariant]
      if (!packageVariant?.editable) {
        throw new Error(`Cannot directly write packaged resource: ${id} (${targetVariant})`)
      }
    }

    const previous = this.#readMetadata(id)
    this.#putRecord(id, targetVariant, record, packageId)
    const change = this.#commitEffectiveChange(id, previous)
    return change ? [change] : []
  }

  setPackageEntries(id: ResourceId, entries: readonly ResourceEntry[]): readonly ResourceChange[] {
    assertResourceId(id)
    const nextEntries = entries.map((entry) => {
      assertResourceEntry(entry)
      return cloneResourceEntry(entry)
    })
    assertUniqueEntryIds(nextEntries, 'resource package entry')

    const pkg = this.#packages.get(id)
    if (!pkg) throw new Error(`Resource package not found: ${id}`)
    const targetVariant = selectWritablePackageVariant(pkg)

    // (id, variant) 全局唯一由 slot 登记；只允许覆盖本包本变体的既有条目。
    // 一个 id 不能既索引资源又索引资源包。
    for (const entry of nextEntries) {
      const stored = this.#slots.get(entry.id)?.[targetVariant]
      if (stored && stored.packageId !== id) {
        throw new Error(`Duplicate resource record: ${entry.id} (${targetVariant})`)
      }
      if (this.#packages.has(entry.id)) {
        throw new Error(`Resource id is occupied by a package: ${entry.id}`)
      }
    }

    const currentVariant = pkg.variants[targetVariant]
    const nextIds = new Set(nextEntries.map((entry) => entry.id))
    const affectedIds = new Set<ResourceId>([...(currentVariant?.entryIds ?? []), ...nextIds])
    const previous = new Map<ResourceId, ResourceMetadata | null>()
    for (const affectedId of affectedIds) previous.set(affectedId, this.#readMetadata(affectedId))

    for (const entryId of currentVariant?.entryIds ?? []) {
      if (!nextIds.has(entryId)) this.#removeRecord(entryId, targetVariant)
    }
    for (const entry of nextEntries) {
      this.#putRecord(entry.id, targetVariant, { ...entry, variant: targetVariant, editable: true }, id)
    }
    if (nextIds.size === 0) delete pkg.variants[targetVariant]
    else pkg.variants[targetVariant] = { editable: true, entryIds: nextIds }
    if (pkg.variants.original || pkg.variants.shadow) this.#packages.set(id, pkg)
    else this.#packages.delete(id)

    return this.#commitBatchChanges(affectedIds, previous)
  }

  setLooseEntries(entries: readonly ResourceEntry[]): readonly ResourceChange[] {
    const nextEntries = entries.map((entry) => {
      assertResourceEntry(entry)
      return cloneResourceEntry(entry)
    })
    assertUniqueEntryIds(nextEntries, 'loose resource entry')

    // 包内 original 占用的 id 不能转为 loose；一个 id 也不能既索引资源又索引资源包。
    for (const entry of nextEntries) {
      if (this.#slots.get(entry.id)?.original?.packageId !== undefined) {
        throw new Error(`Duplicate resource record: ${entry.id} (original)`)
      }
      if (this.#packages.has(entry.id)) {
        throw new Error(`Resource id is occupied by a package: ${entry.id}`)
      }
    }

    const affectedIds = new Set<ResourceId>()
    const previous = new Map<ResourceId, ResourceMetadata | null>()
    const capture = (id: ResourceId) => {
      affectedIds.add(id)
      if (!previous.has(id)) previous.set(id, this.#readMetadata(id))
    }

    // 现有可编辑 loose original 会被整批替换；只读 loose original 保留，可被同 id 新条目覆盖。
    for (const [id, slot] of this.#slots) {
      const stored = slot.original
      if (stored && stored.packageId === undefined && stored.record.editable) {
        capture(id)
        delete slot.original
        if (!slot.shadow) this.#slots.delete(id)
      }
    }
    for (const entry of nextEntries) {
      capture(entry.id)
      this.#putRecord(entry.id, 'original', { ...entry, variant: 'original', editable: true }, undefined)
    }

    return this.#commitBatchChanges(affectedIds, previous)
  }

  getRecord(id: ResourceId): ResourceRecord | null {
    assertResourceId(id)
    const slot = this.#slots.get(id)
    const effective = slot?.shadow ?? slot?.original
    return effective ? cloneResourceRecord(effective.record) : null
  }

  getMetadata(id: ResourceId): ResourceMetadata | null {
    assertResourceId(id)
    const slot = this.#slots.get(id)
    return slot ? createSlotMetadata(slot) : null
  }

  listRecords(query?: ResourceQuery): ResourceRecord[] {
    const selected: { id: ResourceId; record: ResourceRecord }[] = []
    for (const [id, slot] of this.#slots) {
      const effective = slot.shadow ?? slot.original
      if (!effective) continue
      const metadata = createMetadata(effective.record, effective.packageId, Boolean(slot.shadow))
      if (!matchesResourceQuery(metadata, query)) continue
      selected.push({ id, record: cloneResourceRecord(effective.record) })
    }
    return selected.toSorted((left, right) => left.id.localeCompare(right.id)).map((entry) => entry.record)
  }

  listMetadata(query?: ResourceQuery): ResourceMetadata[] {
    const metadataList: ResourceMetadata[] = []
    for (const slot of this.#slots.values()) {
      const metadata = createSlotMetadata(slot)
      if (metadata && matchesResourceQuery(metadata, query)) metadataList.push(metadata)
    }
    return metadataList.toSorted((left, right) => left.id.localeCompare(right.id))
  }

  listPackageSummaries(): ResourcePackageSummary[] {
    return [...this.#packages.entries()]
      .map(([id, pkg]) => ({ id, package: structuredClone(pkg.descriptor) }))
      .toSorted((left, right) => left.id.localeCompare(right.id))
  }

  listPackageRecords(id?: ResourceId): ResourcePackageRecord[] {
    const records: ResourcePackageRecord[] = []
    for (const [packageId, pkg] of this.#packages) {
      if (id && packageId !== id) continue
      for (const variant of resourceVariants) {
        const variantState = pkg.variants[variant]
        if (!variantState) continue
        records.push({
          id: packageId,
          package: structuredClone(pkg.descriptor),
          variant,
          editable: variantState.editable,
          entries: this.#readPackageEntries(packageId, variant),
        })
      }
    }
    return records.toSorted(
      (left, right) =>
        left.id.localeCompare(right.id) || variantSortIndex(left.variant) - variantSortIndex(right.variant),
    )
  }

  getSources(id: ResourceId): ResourceSource[] {
    assertResourceId(id)
    const slot = this.#slots.get(id)
    if (!slot) return []
    const effectiveVariant = (slot.shadow ?? slot.original)?.record.variant
    return storedVariantValues(slot).map((stored) => ({
      package: this.#readPackageSummary(stored.packageId),
      effective: stored.record.variant === effectiveVariant,
      record: cloneResourceRecord(stored.record),
    }))
  }

  subscribe(query: ResourceQuery, listener: ResourceListener, options?: ResourceSubscriptionOptions): void {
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

  exportPersistentSnapshot(): ResourceSnapshot {
    const looseRecords = [...this.#slots.values()]
      .flatMap(storedVariantValues)
      .filter((stored) => stored.packageId === undefined)
      .toSorted(
        (left, right) =>
          left.record.id.localeCompare(right.record.id) ||
          variantSortIndex(left.record.variant) - variantSortIndex(right.record.variant),
      )
      .map((stored) => cloneResourceRecord(stored.record))
    return [...looseRecords, ...this.listPackageRecords()]
  }

  #loadPackageRecord(record: ResourcePackageRecord): void {
    const pkg = this.#packages.get(record.id)
    if (pkg) {
      if (pkg.variants[record.variant]) {
        throw new Error(`Duplicate resource package: ${record.id} (${record.variant})`)
      }
      if (packageDescriptorKey(pkg.descriptor) !== packageDescriptorKey(record.package)) {
        throw new Error(`Resource package identity conflict: ${record.id}`)
      }
    }

    const entryIds = new Set<ResourceId>()
    for (const entry of record.entries) {
      const slot = this.#slots.get(entry.id) ?? {}
      if (slot[record.variant]) {
        throw new Error(`Duplicate resource record: ${entry.id} (${record.variant})`)
      }
      slot[record.variant] = {
        record: { ...cloneResourceEntry(entry), variant: record.variant, editable: record.editable },
        packageId: record.id,
      }
      this.#slots.set(entry.id, slot)
      entryIds.add(entry.id)
    }

    const target = pkg ?? { descriptor: structuredClone(record.package), variants: {} }
    target.variants[record.variant] = { editable: record.editable, entryIds }
    this.#packages.set(record.id, target)
  }

  #loadLooseRecord(record: ResourceRecord): void {
    const slot = this.#slots.get(record.id) ?? {}
    if (slot[record.variant]) {
      throw new Error(`Duplicate resource record: ${record.id} (${record.variant})`)
    }
    slot[record.variant] = { record: cloneResourceRecord(record), packageId: undefined }
    this.#slots.set(record.id, slot)
  }

  /** 写入一份物理记录；record 必须是调用方新建的对象，store 直接持有。 */
  #putRecord(
    id: ResourceId,
    variant: ResourceVariant,
    record: ResourceRecord,
    packageId: ResourceId | undefined,
  ): void {
    const slot = this.#slots.get(id) ?? {}
    slot[variant] = { record, packageId }
    this.#slots.set(id, slot)
  }

  /** 删除一份物理记录，并同步收缩其所在的包成员关系。 */
  #removeRecord(id: ResourceId, variant: ResourceVariant): void {
    const slot = this.#slots.get(id)
    const stored = slot?.[variant]
    if (!slot || !stored) throw new Error(`Resource source not found: ${id} (${variant})`)

    if (stored.packageId !== undefined) {
      this.#removePackageMembership(stored.packageId, variant, id)
    }
    delete slot[variant]
    if (!slot.original && !slot.shadow) this.#slots.delete(id)
  }

  #removePackageMembership(packageId: ResourceId, variant: ResourceVariant, id: ResourceId): void {
    const pkg = this.#packages.get(packageId)
    const variantState = pkg?.variants[variant]
    if (!pkg || !variantState) {
      throw new Error(`Resource package source not found: ${packageId} (${variant})`)
    }
    variantState.entryIds.delete(id)
    if (variantState.entryIds.size === 0) delete pkg.variants[variant]
    if (!pkg.variants.original && !pkg.variants.shadow) this.#packages.delete(packageId)
  }

  #readPackageEntries(packageId: ResourceId, variant: ResourceVariant): ResourceEntry[] {
    const variantState = this.#packages.get(packageId)?.variants[variant]
    if (!variantState) return []
    const entries: ResourceEntry[] = []
    for (const entryId of variantState.entryIds) {
      const stored = this.#slots.get(entryId)?.[variant]
      // 成员关系与 slot 同步维护；走到这里说明内部状态被破坏，直接暴露比静默跳过更安全。
      if (!stored) throw new Error(`Resource package entry not found: ${entryId} (${variant})`)
      entries.push(toResourceEntry(stored.record))
    }
    return entries
  }

  #readPackageSummary(packageId: ResourceId | undefined): ResourcePackageSummary | undefined {
    if (packageId === undefined) return undefined
    const pkg = this.#packages.get(packageId)
    return pkg ? { id: packageId, package: structuredClone(pkg.descriptor) } : undefined
  }

  #readMetadata(id: ResourceId): ResourceMetadata | null {
    const slot = this.#slots.get(id)
    return slot ? createSlotMetadata(slot) : null
  }

  #commitEffectiveChange(id: ResourceId, previous?: ResourceMetadata | null) {
    const change = createEffectiveChange(id, previous ?? undefined, this.#readMetadata(id) ?? undefined)
    if (change) this.#emit({ changes: [change] })
    return change
  }

  #commitBatchChanges(
    affectedIds: Set<ResourceId>,
    previous: Map<ResourceId, ResourceMetadata | null>,
  ): readonly ResourceChange[] {
    const changes = [...affectedIds]
      .toSorted((left, right) => left.localeCompare(right))
      .map((id) => createEffectiveChange(id, previous.get(id) ?? undefined, this.#readMetadata(id) ?? undefined))
      .filter((change): change is ResourceChange => change !== null)
    if (changes.length > 0) this.#emit({ changes })
    return changes
  }

  #emit(event: ResourceEvent): void {
    this.#events.dispatchEvent(new CustomEvent<ResourceEvent>(resourceChangeEventType, { detail: event }))
  }
}

/** 根据资源记录选择物理资源包；返回 null 时资源作为 loose record 保留。 */
export type ResourcePackageResolver = (record: ResourceRecord) => ResourcePackageSelection | null

/** 将逻辑资源打包成物理集合；资源包归属由调用方 resolver 决定，通常在构建期完成。 */
export function createResourcePackageSnapshot(
  records: readonly ResourceRecord[],
  resolvePackage: ResourcePackageResolver,
): ResourceSnapshot {
  const packages = new Map<string, ResourcePackageRecord>()
  const resources: ResourceRecord[] = []
  for (const record of records) {
    assertResourceRecord(record)
    const selection = resolvePackage(record)
    if (!selection) {
      resources.push(cloneResourceRecord(record))
      continue
    }
    const key = `${selection.id}\u0000${record.variant}`
    const existing = packages.get(key)
    if (
      existing &&
      (existing.id !== selection.id ||
        packageDescriptorKey(existing.package) !== packageDescriptorKey(selection.package) ||
        existing.editable !== record.editable)
    ) {
      throw new Error(`Resource package identity conflict: ${selection.id} (${record.variant})`)
    }
    const pkg = existing ?? {
      id: selection.id,
      package: structuredClone(selection.package),
      variant: record.variant,
      editable: record.editable,
      entries: [],
    }
    if (pkg.entries.some((entry) => entry.id === record.id)) {
      throw new Error(`Duplicate resource record: ${record.id} (${record.variant})`)
    }
    pkg.entries = [...pkg.entries, toResourceEntry(record)]
    packages.set(key, pkg)
  }
  return [
    ...resources,
    ...[...packages.values()].toSorted(
      (left, right) =>
        left.id.localeCompare(right.id) || variantSortIndex(left.variant) - variantSortIndex(right.variant),
    ),
  ]
}

/** 将物理资源包快照展开为包含 original/shadow 变体的扁平记录；不执行 effective 选择。 */
export function flattenResourcePackageSnapshot(snapshot: ResourceSnapshot): ResourceRecord[] {
  assertResourceSnapshot(snapshot)
  return snapshot.flatMap((root) => {
    if (!isResourcePackageRecord(root)) return [cloneResourceRecord(root)]
    return root.entries.map((entry) => ({
      ...cloneResourceEntry(entry),
      variant: root.variant,
      editable: root.editable,
    }))
  })
}

function storedVariantValues(slot: ResourceSlot): StoredRecord[] {
  return [slot.original, slot.shadow].filter((stored): stored is StoredRecord => Boolean(stored))
}

/** 从 slot 现算 effective 元数据。 */
function createSlotMetadata(slot: ResourceSlot): ResourceMetadata | null {
  const effective = slot.shadow ?? slot.original
  if (!effective) return null
  return createMetadata(effective.record, effective.packageId, Boolean(slot.shadow))
}

/** 选择普通写入的目标变体：已有 shadow 更新 shadow，可编辑 original 更新 original，只读 original 生成 shadow。 */
function selectWritableVariant(slot: ResourceSlot | undefined): ResourceVariant | null {
  if (slot?.shadow) return 'shadow'
  if (slot?.original?.record.editable) return 'original'
  if (slot?.original) return 'shadow'
  return null
}

/** 选择资源包写入的目标变体；包内记录整体替换时沿用与普通写入相同的规则。 */
function selectWritablePackageVariant(pkg: StoredPackage): ResourceVariant {
  if (pkg.variants.shadow) return 'shadow'
  if (pkg.variants.original?.editable) return 'original'
  return 'shadow'
}

function createMetadata(
  record: ResourceRecord,
  packageId: ResourceId | undefined,
  hasShadow: boolean,
): ResourceMetadata {
  return {
    id: record.id,
    packageId,
    fields: structuredClone(record.fields),
    createdAt: record.createdAt,
    mimeType: record.content.mimeType,
    hasShadow,
    variant: record.variant,
    editable: record.editable,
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
      // 删除 shadow 后 effective 记录重新显示 original，资源并未消失，所以单独用 reveal 类型。
      type: previous.variant === 'shadow' && next.variant === 'original' ? 'reveal' : 'update',
    }
  }
  return null
}

function matchesResourceQuery(metadata: ResourceMetadata, query?: ResourceQuery): boolean {
  if (!query) return true
  if (query.ids && !query.ids.includes(metadata.id)) return false
  if (query.packageId && query.packageId !== metadata.packageId) return false
  if (query.mimeType && metadata.mimeType !== query.mimeType) return false
  if (query.prefix && !metadata.id.startsWith(query.prefix)) return false
  if (query.resourceType && metadata.fields.resourceType !== query.resourceType) return false
  if (query.variant && metadata.variant !== query.variant) return false
  return true
}

function assertResourceSnapshot(snapshot: ResourceSnapshot): void {
  if (!Array.isArray(snapshot)) throw new Error('Invalid Resource Snapshot.')
  for (const root of snapshot) {
    if (isResourcePackageRecord(root)) assertResourcePackageRecord(root)
    else assertResourceRecord(root)
  }
}

function isResourcePackageRecord(root: ResourceRecord | ResourcePackageRecord): root is ResourcePackageRecord {
  return Boolean(root && typeof root === 'object' && 'package' in root && 'entries' in root)
}

function assertResourceRecord(record: ResourceRecord): void {
  if (
    !record ||
    typeof record.id !== 'string' ||
    !record.content ||
    typeof record.content.mimeType !== 'string' ||
    typeof record.content.data !== 'string' ||
    !record.fields ||
    Array.isArray(record.fields) ||
    !hasValidVariantFields(record)
  ) {
    throw new Error(`Invalid loose resource: ${String(record?.id ?? '')}`)
  }
  assertResourceId(record.id)
}

function assertResourcePackageRecord(record: ResourcePackageRecord): void {
  if (
    !record ||
    typeof record.id !== 'string' ||
    !record.package ||
    !hasValidVariantFields(record) ||
    !Array.isArray(record.entries)
  ) {
    throw new Error(`Invalid resource package: ${String(record?.id ?? '')}`)
  }
  assertResourceId(record.id)
  for (const entry of record.entries) assertResourceEntry(entry)
}

function assertResourceEntry(entry: ResourceEntry): void {
  if (
    !entry ||
    typeof entry.id !== 'string' ||
    !entry.content ||
    typeof entry.content.mimeType !== 'string' ||
    typeof entry.content.data !== 'string' ||
    !entry.fields ||
    Array.isArray(entry.fields)
  ) {
    throw new Error(`Invalid resource package entry: ${String(entry?.id ?? '')}`)
  }
  assertResourceId(entry.id)
}

function isResourceVariant(value: unknown): value is ResourceVariant {
  return value === 'original' || value === 'shadow'
}

/** 快照顶层记录共享的 variant/editable 不变量：变体合法、editable 是布尔，且 shadow 必须是可编辑覆盖。 */
function hasValidVariantFields(record: { variant: ResourceVariant; editable: boolean }): boolean {
  return (
    isResourceVariant(record.variant) &&
    typeof record.editable === 'boolean' &&
    !(record.variant === 'shadow' && !record.editable)
  )
}

function packageDescriptorKey(descriptor: ResourcePackageDescriptor): string {
  return JSON.stringify(descriptor)
}

function toResourceEntry(record: ResourceRecord): ResourceEntry {
  return {
    id: record.id,
    content: structuredClone(record.content),
    fields: structuredClone(record.fields),
    ...(record.createdAt !== undefined ? { createdAt: record.createdAt } : {}),
    ...(record.updatedAt !== undefined ? { updatedAt: record.updatedAt } : {}),
  }
}

function cloneResourceEntry(entry: ResourceEntry): ResourceEntry {
  return structuredClone(entry)
}

function cloneResourceRecord(record: ResourceRecord): ResourceRecord {
  return structuredClone(record)
}

function variantSortIndex(variant: ResourceVariant): number {
  return variant === 'original' ? 0 : 1
}

function assertUniqueEntryIds(entries: readonly ResourceEntry[], label: string): void {
  const ids = new Set<string>()
  for (const entry of entries) {
    if (ids.has(entry.id)) throw new Error(`Duplicate ${label}: ${entry.id}`)
    ids.add(entry.id)
  }
}

function assertResourceId(id: string): void {
  if (typeof id !== 'string' || id.length === 0 || /[\r\n]/.test(id)) {
    throw new Error(`Invalid resource ID: ${String(id)}`)
  }
}

export function createTextResourceRecord(
  id: string,
  text: string,
  mimeType: string,
  options: Partial<Omit<ResourceRecord, 'id' | 'content'>> = {},
): ResourceRecord {
  return {
    id,
    content: { mimeType, data: text },
    fields: {},
    variant: 'original',
    editable: true,
    ...options,
  }
}
