import {
  type PluginResourceBundle,
  type Resource,
  type ResourceBundle,
  ResourceStore,
  type StoreItem
} from '@lite-wiki/core'
import { componentResourcePrefix, documentsBundleId } from '@lite-wiki/wiki-domain/helpers'
import { expect, test } from 'vitest'
import { openWikiVault, restoreWikiContent, sealWikiContent, vaultResourceId, wikiVaultResourceType } from './seal.ts'

const documentEntry: Resource = {
  id: 'AbCdEfGhIjKlMnOpQrStUv',
  content: { mimeType: 'text/markdown', data: '# 机密文档\n\n正文' },
  fields: { resourceType: 'document', title: '机密标题', slug: 'secret', parentId: null },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z'
}
const documents: ResourceBundle = { id: documentsBundleId, bundleType: 'documents', entries: [documentEntry] }
const component: Resource = {
  id: `${componentResourcePrefix}Panel.tsx`,
  content: { mimeType: 'text/tsx', data: 'export default () => <p>机密组件</p>' },
  fields: { resourceType: 'component', title: 'Panel.tsx' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z'
}
const asset: Resource = {
  id: 'assets/机密图片.png',
  readonly: true,
  content: { mimeType: 'image/png', data: 'AAECAw==' },
  fields: { resourceType: 'asset' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z'
}
const platform: ResourceBundle = {
  id: '$:/core',
  readonly: true,
  bundleType: 'core',
  entries: [
    { id: '$:/core/main.js', content: { mimeType: 'application/javascript', data: 'export default 1' }, fields: {} }
  ]
}
const encryptionBundle: PluginResourceBundle = {
  id: '$:/plugins/@lite-wiki/encryption',
  readonly: true,
  bundleType: 'plugin',
  title: '@lite-wiki/encryption',
  enabled: true,
  manifest: { id: '@lite-wiki/encryption', version: '0.1.0', pluginDependencies: [] },
  entries: [
    {
      id: '$:/plugins/@lite-wiki/encryption/lifecycle.js',
      content: { mimeType: 'application/javascript', data: 'export default { activate() {} }' },
      fields: {}
    }
  ]
}
const password = '正确口令'

const findVault = (items: readonly StoreItem[]): Resource => {
  const vault = items
    .filter((item): item is ResourceBundle => 'entries' in item)
    .flatMap(({ entries }) => entries)
    .find(({ id }) => id === vaultResourceId)
  if (!vault) throw new Error('Vault is missing.')
  return vault
}

test('封存后快照不含明文，用口令还原出相同的内容条目', async () => {
  const items: StoreItem[] = [platform, documents, component, asset, encryptionBundle]
  const sealed = await sealWikiContent(items, password)

  expect(sealed.map(({ id }) => id)).toStrictEqual(['$:/core', '$:/plugins/@lite-wiki/encryption'])
  expect(JSON.stringify(sealed)).not.toMatch(/机密/)
  const vault = findVault(sealed)
  expect(vault).toMatchObject({ readonly: true, fields: { resourceType: wikiVaultResourceType } })
  await expect(openWikiVault(vault, password)).resolves.toStrictEqual([documents, component, asset])
  await expect(openWikiVault(vault, '错误口令')).rejects.toMatchObject({ code: 'wrongPassword' })
})

test('再次封存时用当前内容替换旧门封，旧口令不再有效', async () => {
  const sealed = await sealWikiContent([documents, encryptionBundle], password)
  const edited: ResourceBundle = {
    ...documents,
    entries: [{ ...documentEntry, content: { mimeType: 'text/markdown', data: '# 修改后的文档' } }]
  }
  const restored: StoreItem[] = [...sealed, edited]

  const resealed = await sealWikiContent(restored, '新口令')

  expect(JSON.stringify(resealed)).not.toMatch(/机密|修改后的文档/)
  const entries = (resealed[0] as ResourceBundle).entries
  expect(entries.filter(({ id }) => id === vaultResourceId)).toHaveLength(1)
  await expect(openWikiVault(findVault(resealed), password)).rejects.toMatchObject({ code: 'wrongPassword' })
  await expect(openWikiVault(findVault(resealed), '新口令')).resolves.toStrictEqual([edited])
})

test('加密插件的 Bundle 不在快照中时拒绝封存', async () => {
  await expect(sealWikiContent([documents], password)).rejects.toThrow(/Plugin Bundle/)
})

test('还原内容时写回文档、组件和图片，并保留已有的可写条目', async () => {
  const sealed = await sealWikiContent([platform, documents, component, asset, encryptionBundle], password)
  const store = new ResourceStore(sealed)

  restoreWikiContent(store, await openWikiVault(findVault(sealed), password))

  expect(store.getBundle(documentsBundleId)).toStrictEqual(documents)
  expect(store.getResource(component.id)).toStrictEqual(component)
  // 写回的资源都是可写版本；图片的只读原件已随明文一起被门封取代。
  const { readonly: _readonly, ...writableAsset } = asset
  expect(store.getResource(asset.id)).toStrictEqual(writableAsset)
  expect(store.listResources()).toHaveLength(6)

  const edited: ResourceBundle = {
    ...documents,
    entries: [{ ...documentEntry, fields: { ...documentEntry.fields, title: '新标题' } }]
  }
  store.writeBundle(documentsBundleId, { bundleType: edited.bundleType, entries: edited.entries })
  restoreWikiContent(store, [documents])
  expect(store.getBundle(documentsBundleId)).toStrictEqual(edited)
})
