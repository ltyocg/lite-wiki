import { isResourceBundle, ResourceStore, type StoreItem } from '@lite-wiki/core'
import { documentsBundle } from './content-bundles.ts'
import { isDocumentContentType } from './wiki-content.ts'
import { componentResourcePrefix, createComponentResourceId } from './wiki-paths.ts'
import { readWikiContent } from './wiki-storage.ts'

function isEditableWikiItem(item: StoreItem): boolean {
  return item.id === documentsBundle.id || item.id.startsWith(componentResourcePrefix)
}

/** 选取物理记录，保留文档 Bundle 中的顺序，不把生效视图作为保存格式。 */
export function selectEditableWikiItems(items: readonly StoreItem[]): StoreItem[] {
  return items.filter(isEditableWikiItem)
}

/** 服务端写入边界。合并到应用快照之前，不允许相同 ID 的只读版本、模块别名或平台资源。 */
export function validateEditableWikiItems(snapshot: unknown): StoreItem[] {
  const store = ResourceStore.fromSnapshot(snapshot)
  const items = store.exportItems()
  for (const item of items) {
    if (!isEditableWikiItem(item) || item.readonly) throw new Error(`Not editable Wiki content: ${item.id}`)
    if (item.id === documentsBundle.id) {
      if (!isResourceBundle(item) || item.bundleType !== documentsBundle.bundleType || item.moduleAliases !== undefined)
        throw new Error('Invalid documents bundle.')
      for (const entry of item.entries) {
        if (
          entry.readonly ||
          !/^[0-9A-Za-z]{22}$/.test(entry.id) ||
          entry.fields.resourceType !== 'document' ||
          !isDocumentContentType(entry.content.mimeType)
        )
          throw new Error(`Invalid Wiki document: ${entry.id}`)
      }
    } else if (isResourceBundle(item)) {
      throw new Error(`Expected a loose Wiki file: ${item.id}`)
    }
  }

  // 复用领域读取规则检查父子关系、路径和格式，并拒绝在生效视图中会被静默忽略的记录。
  const wiki = readWikiContent(store)
  const kindsById = new Map(
    [...wiki.userComponents, ...wiki.userStyles, ...wiki.userDirectories].map((file) => [
      createComponentResourceId(file.path),
      file.kind
    ])
  )
  for (const item of items) {
    if (isResourceBundle(item)) continue
    const kind = kindsById.get(item.id)
    const { mimeType, data } = item.content
    if (
      kind !== item.fields.resourceType ||
      !(
        (kind === 'component' && (mimeType === 'text/jsx' || mimeType === 'text/tsx')) ||
        (kind === 'style' && mimeType === 'text/css') ||
        (kind === 'directory' && mimeType === 'text/plain' && data === '')
      )
    )
      throw new Error(`Invalid Wiki file: ${item.id}`)
  }
  return items
}
