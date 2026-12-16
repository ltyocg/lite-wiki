import {
  createRecordCatalogFrom,
  RuntimeModuleLoader,
  type RuntimeResourceCatalog,
  systemMainPath
} from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'

try {
  await startLiteWiki()
} catch (error) {
  console.error(error)
  const pre = document.createElement('pre')
  pre.setAttribute('data-lite-wiki-bootstrap-error', '')
  pre.attributeStyleMap.set('white-space', 'pre-wrap')
  pre.attributeStyleMap.set('font-family', 'ui-monospace, SFMono-Regular, Consolas, monospace')
  pre.textContent = error instanceof Error ? (error.stack ?? error.message) : String(error)
  document.body.appendChild(pre)
}

interface RuntimeResource {
  id: string
  readonly?: boolean
  content: {
    mimeType: string
    data: string
  }
  fields?: Readonly<Record<string, unknown>>
  createdAt?: string
  updatedAt?: string
}

interface RuntimeResourceBundle {
  id: string
  readonly?: boolean
  bundleType: string
  entries: readonly RuntimeResource[]
  /** 裸模块说明符到 Bundle 内 ResourceId 的映射；唯一性由构建方保证。 */
  moduleAliases?: Readonly<Record<string, string>>
}

async function startLiteWiki(): Promise<void> {
  const store = await readInitialStore()
  const catalog = prepareRuntimeCatalog(store)
  if (!catalog.read(systemMainPath)) throw new Error(`Entry module not found: ${systemMainPath}`)
  const runtimeModuleLoader = new RuntimeModuleLoader(catalog)
  runtimeInitializationApi.set(store, catalog, runtimeModuleLoader)

  const { default: start } = await runtimeModuleLoader.import(systemMainPath)
  if (typeof start !== 'function')
    throw new Error(`Core entry must default-export a startup function: ${systemMainPath}`)
  await start()
}

async function readInitialStore(): Promise<unknown> {
  const embedded = readHtmlJsonStore()
  const connection = document.querySelector<HTMLMetaElement>('head > meta[name="lite-wiki-server"]')
  if (!connection || !/^https?:$/.test(document.location.protocol)) return embedded
  if (!Array.isArray(embedded)) throw new Error('Invalid LiteWiki Store content.')

  const response = await fetch(new URL('/api/v1/wiki', document.URL), {
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000)
  })
  if (!response.ok) throw new Error(`Failed to load the server Wiki (${response.status}). Reload to retry.`)
  const etag = response.headers.get('ETag')
  const editable: unknown = await response.json()
  if (!etag || etag.startsWith('W/') || !Array.isArray(editable)) throw new Error('Invalid server Wiki snapshot.')
  connection.content = etag
  return [...embedded, ...editable]
}

/** 展开启动快照并交给 Runtime 完成生效资源选择、别名合并与目录构建。 */
function prepareRuntimeCatalog(store: unknown): RuntimeResourceCatalog {
  if (!Array.isArray(store)) throw new Error('Invalid LiteWiki Store content.')
  const candidates: RuntimeResource[] = []
  const aliasSources: RuntimeResourceBundle[] = []
  for (const item of store) {
    if (isRuntimeResourceBundle(item)) {
      aliasSources.push(item)
      candidates.push(...item.entries)
      continue
    }
    candidates.push(item)
  }
  return createRecordCatalogFrom(candidates, aliasSources)
}

function isRuntimeResourceBundle(item: unknown): item is RuntimeResourceBundle {
  return Boolean(item && typeof item === 'object' && 'bundleType' in item)
}

function readHtmlJsonStore(): unknown {
  const element = document.querySelector<HTMLScriptElement>('script[data-lite-wiki="store"][type="application/json"]')
  if (!element) throw new Error('LiteWiki store not found.')
  try {
    return JSON.parse(element.textContent ?? '{}')
  } catch (cause) {
    throw new Error('Failed to parse lite-wiki Store.', { cause })
  }
}
