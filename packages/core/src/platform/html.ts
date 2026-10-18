export function findHtmlStoreScript(root: ParentNode, storeName: string): HTMLScriptElement | null {
  return (
    [...root.querySelectorAll<HTMLScriptElement>('script')].find(
      (candidate) => candidate.type === 'application/json' && candidate.dataset.liteWikiStore === storeName,
    ) ?? null
  )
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
