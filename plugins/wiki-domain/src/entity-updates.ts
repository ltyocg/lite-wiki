import type { LiteWikiEntity } from './local-store.ts'

/** 只复制发生字段变化的实体，数组和其他对象按引用比较。 */
export function updateEntity<T extends LiteWikiEntity>(entity: T, patch: Partial<NoInfer<T>>): T {
  const unchanged = Object.entries(patch).every(([key, value]) => Object.is(entity[key as keyof T], value))
  return unchanged ? entity : { ...entity, ...patch }
}

/** 更新后所有实体仍是原引用时，集合也保持原引用。 */
export function updateEntities<T extends LiteWikiEntity>(entities: T[], update: (entity: T) => T): T[] {
  const next = entities.map(update)
  return next.every((entity, index) => entity === entities[index]) ? entities : next
}
