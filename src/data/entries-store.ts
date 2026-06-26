import type {WorkspaceSeeds} from '../features/wiki/types.ts'

const entriesStoreClassName = 'lite-wiki:entries-store'

export function readWorkspaceSeeds(): WorkspaceSeeds {
  const scriptElement = [...document.scripts].find(
    (element) =>
      element.type === 'application/json' && element.classList.contains(entriesStoreClassName),
  )

  if (!scriptElement) {
    throw new Error('未找到 LiteWiki 条目仓库。')
  }

  const parsedValue = JSON.parse(scriptElement.textContent ?? '{}') as Partial<WorkspaceSeeds>

  return {
    documents: Array.isArray(parsedValue.documents) ? parsedValue.documents : [],
    ...(Array.isArray(parsedValue.components) ? { components: parsedValue.components } : {}),
  }
}
