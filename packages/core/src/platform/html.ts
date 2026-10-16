export function findHtmlStoreScript(root: ParentNode, storeName: string): HTMLScriptElement | null {
  return (
    [...root.querySelectorAll<HTMLScriptElement>('script')].find(
      (candidate) => candidate.type === 'application/json' && candidate.dataset.liteWikiStore === storeName,
    ) ?? null
  )
}

export function readHtmlJsonStore<T>(storeName: string, schemaVersion: number, label: string): T {
  const element = findHtmlStoreScript(document, storeName)
  if (!element) throw new Error(`未找到 LiteWiki ${storeName} 数据包。`)
  if (element.dataset.schemaVersion !== String(schemaVersion)) {
    throw new Error(`LiteWiki ${storeName} 的 schema 版本无效：${element.dataset.schemaVersion ?? 'unknown'}`)
  }

  try {
    return JSON.parse(element.textContent ?? '{}') as T
  } catch (error) {
    throw new Error(`${label}解析失败。`, { cause: error })
  }
}

export function pruneHtmlRuntimeNodes(root: ParentNode): void {
  const titleElement = root.querySelector('head > title')
  if (titleElement) removeFollowingSiblings(titleElement)

  const bootstrapScriptElement = root.querySelector('script[data-lite-wiki-bootstrap][type="module"]')
  if (bootstrapScriptElement instanceof HTMLScriptElement && bootstrapScriptElement.src === '') {
    removeFollowingSiblings(bootstrapScriptElement)
  }
}

function removeFollowingSiblings(node: Node): void {
  while (node.nextSibling) node.nextSibling.remove()
}
