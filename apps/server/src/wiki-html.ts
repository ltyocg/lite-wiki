import {
  bootstrapMarkerName,
  findHtmlStoreScript,
  isPluginResourceBundle,
  isResourceBundle,
  liteWikiDataAttribute,
  planApplicationUIChoices,
  type Resource,
  ResourceStore,
  serializeApplicationHtmlDocument,
  serverConnectionMetaName,
  type StoreItem
} from '@lite-wiki/core'
import { selectEditableWikiItems, validateEditableWikiItems } from '@lite-wiki/wiki-domain/helpers'
import { JSDOM } from 'jsdom'
import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs'

const maxHtmlBytes = 64 * 1024 * 1024
const assetMimeTypes = new Set(['image/gif', 'image/x-icon', 'image/jpeg', 'image/png', 'image/webp'])

export type WikiSeed = { items: StoreItem[]; assets: Resource[] }

export function readHtmlFile(path: string | URL): string {
  const file = openSync(path, 'r')
  try {
    const stat = fstatSync(file)
    if (!stat.isFile() || stat.size > maxHtmlBytes) throw new Error('Expected an HTML file of at most 64 MiB.')
    const bytes = readFileSync(file)
    if (bytes.length > maxHtmlBytes) throw new Error('HTML file exceeds 64 MiB.')
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } finally {
    closeSync(file)
  }
}

export function readWikiSeed(html: string): WikiSeed {
  return withWikiHtml(html, (_document, _script, items) => ({
    items: validateEditableWikiItems(selectEditableWikiItems(items)),
    assets: validateWikiAssets(items.filter(isAssetItem))
  }))
}

export function validateWikiAssets(snapshot: unknown): Resource[] {
  return ResourceStore.fromSnapshot(snapshot)
    .exportItems()
    .map((item) => {
      if (
        isResourceBundle(item) ||
        !isAssetItem(item) ||
        !item.readonly ||
        item.fields.resourceType !== 'asset' ||
        !assetMimeTypes.has(item.content.mimeType) ||
        Buffer.from(item.content.data, 'base64').toString('base64') !== item.content.data
      )
        throw new Error(`Invalid Wiki image: ${item.id}`)
      return item
    })
}

/** Derive the served shell from the trusted build, never from imported HTML. */
export function createServerPage(
  html: string,
  assets: readonly Resource[],
  editableItems: readonly StoreItem[]
): string {
  return withWikiHtml(html, (document, script, items) => {
    const editable = new Set(selectEditableWikiItems(items))
    const locked = [...items.filter((item) => !editable.has(item) && !isAssetItem(item)), ...assets]
    ResourceStore.fromSnapshot([...locked, ...editableItems])
    const choices = planApplicationUIChoices(
      locked
        .filter(isResourceBundle)
        .filter(isPluginResourceBundle)
        .filter(({ enabled }) => enabled)
        .map(({ manifest }) => manifest)
    )
    if (choices.length !== 1 || choices[0].pluginId !== '@lite-wiki/wiki-ui')
      throw new Error('The server needs a build with Wiki UI as its only enabled UI. Run pnpm build.')

    script.textContent = JSON.stringify(locked)
    const meta = document.createElement('meta')
    meta.name = serverConnectionMetaName
    document.head.appendChild(meta)
    // 构建产物的 noscript 清单描述的是种子，不是当前服务中的文档。
    const noscript = document.querySelector('noscript[data-lite-wiki-plugin="@lite-wiki/noscript"]')
    if (noscript) noscript.textContent = 'LiteWiki requires JavaScript.'
    return serializeApplicationHtmlDocument(document)
  })
}

function withWikiHtml<T>(
  html: string,
  run: (document: Document, script: HTMLScriptElement, items: StoreItem[]) => T
): T {
  // JSDOM 默认既不执行脚本，也不加载子资源；只读 Store 节点的文本。
  const dom = new JSDOM(html)
  try {
    const { document } = dom.window
    const script = findHtmlStoreScript(document)
    if (
      !script ||
      document.querySelectorAll('script[data-lite-wiki="store"][type="application/json"]').length !== 1 ||
      !document.querySelector(`script[${liteWikiDataAttribute}="${bootstrapMarkerName}"][type="module"]`) ||
      document.querySelector(`head > meta[name="${serverConnectionMetaName}"]`)
    )
      throw new Error('Expected a standalone lite-wiki HTML file with exactly one Store.')
    const items = ResourceStore.fromSnapshot(JSON.parse(script.textContent ?? '')).exportItems()
    return run(document, script, items)
  } finally {
    dom.window.close()
  }
}

function isAssetItem(item: StoreItem): boolean {
  return item.id.startsWith('assets/')
}
