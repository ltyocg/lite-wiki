import {
  isResourceBundle,
  type Resource,
  type ResourceBundle,
  type StoreChange,
  type StoreItem,
  type StoreReader,
  type StoreWriter
} from '@lite-wiki/core'
import { componentResourcePrefix, documentsBundleId } from '@lite-wiki/wiki-domain/helpers'
import { decryptVault, encryptVault } from './crypto.ts'

export const encryptionPluginId = '@lite-wiki/encryption'

/** 保存密文的资源；归加密插件的 Bundle 所有，导出时整体替换。 */
export const vaultResourceId = `$:/plugins/${encryptionPluginId}/vault`

export const wikiVaultResourceType = 'encrypted-vault'

const vaultBundleId = `$:/plugins/${encryptionPluginId}`

/** 随应用发布、由用户产生的 Wiki 内容：文档、组件、样式、目录和图片。 */
const isWikiContent = (item: StoreItem): boolean =>
  item.id === documentsBundleId || item.id.startsWith(componentResourcePrefix) || isWikiAsset(item)

const isWikiAsset = (item: StoreItem): boolean => !isResourceBundle(item) && item.fields.resourceType === 'asset'

const isVaultBundle = (item: StoreItem): item is ResourceBundle => isResourceBundle(item) && item.id === vaultBundleId

/**
 * 把快照中的 Wiki 内容替换为一个门封资源；其余条目保持原顺序。构建和运行时导出共用，
 * 已有门封会被当前内容重新生成的新门封取代。
 */
export const sealWikiContent = async (items: readonly StoreItem[], password: string): Promise<readonly StoreItem[]> => {
  const bundle = items.find(isVaultBundle)
  if (!bundle) throw new Error(`Wiki vault requires the Plugin Bundle: ${vaultBundleId}`)
  const retained = items.filter((item) => !isWikiContent(item))
  const sealed = await encryptVault(JSON.stringify(items.filter(isWikiContent)), password)
  const now = new Date().toISOString()
  const vault: Resource = {
    id: vaultResourceId,
    readonly: true,
    content: { mimeType: 'application/json', data: sealed },
    fields: { resourceType: wikiVaultResourceType },
    createdAt: now,
    updatedAt: now
  }
  return retained.map((item) =>
    item === bundle
      ? { ...item, entries: [...item.entries.filter((entry) => entry.id !== vaultResourceId), vault] }
      : item
  )
}

/** 解开门封并返回原始的 Wiki 内容条目。 */
export const openWikiVault = async (vault: Resource, password: string): Promise<readonly StoreItem[]> => {
  const content: unknown = JSON.parse(await decryptVault(vault.content.data, password))
  if (!Array.isArray(content)) throw new Error('Wiki vault content must be an array of Store items.')
  return content as readonly StoreItem[]
}

/** 把内容写回 Store；同 ID 的可写条目已存在时保留当前内容，不覆盖本次打开后的修改。 */
export const restoreWikiContent = (store: StoreReader & StoreWriter, content: readonly StoreItem[]): void => {
  const changes: StoreChange[] = []
  for (const item of content) {
    const current = store.get(item.id)
    if (current && current.readonly !== true) continue
    if (isResourceBundle(item)) {
      const { readonly: _readonly, ...metadata } = item
      changes.push({ type: 'write-bundle', id: item.id, write: { ...metadata, entries: item.entries } })
    } else {
      const { content: resourceContent, fields, createdAt, updatedAt } = item
      changes.push({
        type: 'write-resource',
        id: item.id,
        write: { content: resourceContent, fields, createdAt, updatedAt }
      })
    }
  }
  store.applyChanges(changes)
}
