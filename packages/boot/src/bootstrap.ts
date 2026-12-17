import {
  createRecordCatalogFrom,
  RuntimeModuleLoader,
  type RuntimeResourceCatalog,
  systemMainPath
} from '@lite-wiki/runtime'
import { getRuntimeInitializationApi } from '@lite-wiki/runtime/initialization'

export type SnapshotSource = (embedded: readonly unknown[]) => readonly unknown[] | Promise<readonly unknown[]>

interface RuntimeResource {
  id: string
  readonly?: boolean
  content: { mimeType: string; data: string }
}

interface RuntimeResourceBundle {
  bundleType: unknown
  entries: readonly RuntimeResource[]
  moduleAliases?: Readonly<Record<string, string>>
}

/** 快照源完成后才建立目录和发布桥接；Core 负责完整物理快照校验。 */
export async function bootstrap(document: Document, source: SnapshotSource): Promise<void> {
  const store = await source(readHtmlJsonStore(document))
  const catalog = prepareRuntimeCatalog(store)
  if (!catalog.read(systemMainPath)) throw new Error(`Entry module not found: ${systemMainPath}`)
  const loader = new RuntimeModuleLoader(catalog)
  getRuntimeInitializationApi().set(store, catalog, loader)

  const { default: start } = await loader.import(systemMainPath)
  if (typeof start !== 'function')
    throw new Error(`Core entry must default-export a startup function: ${systemMainPath}`)
  await start()
}

function prepareRuntimeCatalog(store: readonly unknown[]): RuntimeResourceCatalog {
  const candidates: RuntimeResource[] = []
  const aliasSources: RuntimeResourceBundle[] = []
  for (const item of store) {
    if (isRuntimeResourceBundle(item)) {
      if (!Array.isArray(item.entries)) throw new Error('Invalid startup ResourceBundle entries.')
      aliasSources.push(item)
      for (const entry of item.entries) candidates.push(readCatalogResource(entry))
    } else candidates.push(readCatalogResource(item))
  }
  return createRecordCatalogFrom(candidates, aliasSources)
}

function isRuntimeResourceBundle(item: unknown): item is RuntimeResourceBundle {
  return Boolean(item && typeof item === 'object' && 'bundleType' in item)
}

/** 仅校验构建 Runtime 目录所需的形状，不解释业务字段和 Bundle 类型。 */
function readCatalogResource(item: unknown): RuntimeResource {
  const resource = item as RuntimeResource | null | undefined
  if (
    typeof resource?.id !== 'string' ||
    !resource.id ||
    typeof resource.content?.data !== 'string' ||
    typeof resource.content.mimeType !== 'string'
  )
    throw new Error('Invalid startup Resource.')
  return resource
}

function readHtmlJsonStore(document: Document): readonly unknown[] {
  const element = document.querySelector('script[data-lite-wiki="store"][type="application/json"]')
  if (!element) throw new Error('LiteWiki store not found.')
  let value: unknown
  try {
    value = JSON.parse(element.textContent ?? '')
  } catch (cause) {
    throw new Error('Failed to parse lite-wiki Store.', { cause })
  }
  if (!Array.isArray(value)) throw new Error('Invalid LiteWiki Store content.')
  return value
}
