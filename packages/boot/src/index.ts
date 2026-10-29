import {
  createRecordCatalog,
  createRuntimeModuleLoader,
  isRuntimeResourceBundle,
  type RuntimeResource,
  type RuntimeResourceBundle,
  type RuntimeStoreItem,
  type RuntimeStoreItems,
  systemMainPath,
} from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'

const liteWikiDataAttribute = 'data-lite-wiki'
const resourceStoreName = 'store'

try {
  await startLiteWiki()
} catch (error) {
  renderBootstrapError(error)
}
async function startLiteWiki(): Promise<void> {
  const items = readStoreItems()
  // 保留 ResourceBundle 的 moduleAliases；依赖包的裸模块名（如 @lite-wiki/runtime）依赖这些别名解析。
  const catalog = createRecordCatalog(items)
  if (!catalog.read(systemMainPath)) throw new Error('Entry module not found: ' + systemMainPath)

  const runtimeModuleLoader = createRuntimeModuleLoader(catalog)
  runtimeInitializationApi.setRuntimeBridge(items, runtimeModuleLoader)

  const entryModule = await runtimeModuleLoader.import(systemMainPath)
  const start = entryModule.default
  if (typeof start !== 'function') {
    throw new Error('Core entry must default-export a startup function: ' + systemMainPath)
  }
  await start()
}

function renderBootstrapError(error: unknown): void {
  console.error(error)
  const pre = document.createElement('pre')
  pre.attributeStyleMap.set('white-space', 'pre-wrap')
  pre.attributeStyleMap.set('font-family', 'ui-monospace, SFMono-Regular, Consolas, monospace')
  pre.textContent = error instanceof Error ? (error.stack ?? error.message) : String(error)
  document.body.appendChild(pre)
}

function readStoreItems(): RuntimeStoreItems {
  const candidate = readHtmlJsonStore<unknown>(resourceStoreName, 'LiteWiki Store')
  if (!Array.isArray(candidate)) throw new Error('Invalid LiteWiki Store content.')

  const items = candidate.map((value, index) =>
    isRuntimeResourceBundleCandidate(value)
      ? assertRuntimeResourceBundle(value, index)
      : assertRuntimeResource(value, index)
  )
  assertStoreItems(items)
  return items
}

function readHtmlJsonStore<T>(storeName: string, label: string): T {
  const element = document.querySelector<HTMLScriptElement>(
    'script[' + liteWikiDataAttribute + '="' + CSS.escape(storeName) + '"][type="application/json"]'
  )
  if (!element) throw new Error('LiteWiki ' + storeName + ' store not found.')
  try {
    return JSON.parse(element.textContent ?? '{}') as T
  } catch (cause) {
    throw new Error('Failed to parse ' + label + '.', { cause })
  }
}

function isRuntimeResourceBundleCandidate(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && 'bundleType' in value)
}

function assertRuntimeResource(value: unknown, index: number): RuntimeResource {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid Store Resource ' + (index + 1) + '.')
  }
  const resource = value as Partial<RuntimeResource>
  if (
    typeof resource.id !== 'string' ||
    resource.id.length === 0 ||
    (resource.readonly !== undefined && typeof resource.readonly !== 'boolean') ||
    !resource.content ||
    typeof resource.content !== 'object' ||
    typeof resource.content.mimeType !== 'string' ||
    typeof resource.content.data !== 'string' ||
    !resource.fields ||
    typeof resource.fields !== 'object' ||
    Array.isArray(resource.fields)
  ) {
    throw new Error('Invalid Store Resource ' + (index + 1) + ': ' + String(resource.id ?? ''))
  }
  return resource as RuntimeResource
}

function assertRuntimeResourceBundle(value: unknown, index: number): RuntimeResourceBundle {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid Store ResourceBundle ' + (index + 1) + '.')
  }
  const bundle = value as Partial<RuntimeResourceBundle>
  if (
    typeof bundle.id !== 'string' ||
    bundle.id.length === 0 ||
    (bundle.readonly !== undefined && typeof bundle.readonly !== 'boolean') ||
    typeof bundle.bundleType !== 'string' ||
    bundle.bundleType.trim() === '' ||
    !Array.isArray(bundle.entries) ||
    (bundle.title !== undefined && typeof bundle.title !== 'string') ||
    (bundle.description !== undefined && typeof bundle.description !== 'string') ||
    (bundle.moduleAliases !== undefined &&
      (!bundle.moduleAliases || typeof bundle.moduleAliases !== 'object' || Array.isArray(bundle.moduleAliases)))
  ) {
    throw new Error('Invalid Store ResourceBundle ' + (index + 1) + ': ' + String(bundle.id ?? ''))
  }

  const entries = bundle.entries.map((entry, entryIndex) => {
    if (isRuntimeResourceBundleCandidate(entry)) {
      throw new Error('Nested ResourceBundle entry: ' + (index + 1) + '.' + (entryIndex + 1))
    }
    return assertRuntimeResource(entry, index * 100000 + entryIndex + 1)
  })

  const result = {
    ...bundle,
    entries
  } as RuntimeResourceBundle

  if (result.bundleType === 'plugin') {
    if (typeof result.title !== 'string' || result.title.trim() === '') {
      throw new Error('Plugin ResourceBundle title is missing: ' + result.id)
    }
    if (typeof result.version !== 'string' || result.version.trim() === '') {
      throw new Error('Plugin ResourceBundle version is missing: ' + result.id)
    }
    if (result.requires?.some((dependency) => typeof dependency !== 'string' || dependency.trim() === '')) {
      throw new Error('Plugin ResourceBundle requires is invalid: ' + result.id)
    }
    const entryIds = entries.filter(
      (entry) => entry.id === '$:/plugins/' + result.title + '/index.js' ||
        entry.id === '$:/plugins/' + result.title + '/index.ts' ||
        entry.id === '$:/plugins/' + result.title + '/index.tsx'
    )
    if (entryIds.length !== 1) {
      throw new Error('Plugin ResourceBundle must contain exactly one index.js, index.ts or index.tsx entry: ' + result.id)
    }
  }

  if (result.bundleType === 'dependency') {
    if (typeof result.version !== 'string' || result.version.trim() === '') {
      throw new Error('Dependency ResourceBundle version is missing: ' + result.id)
    }
    if (!result.moduleAliases) throw new Error('Dependency ResourceBundle moduleAliases is missing: ' + result.id)
    const entryIds = new Set(entries.map((entry) => entry.id))
    for (const [resourceId, moduleAlias] of Object.entries(result.moduleAliases)) {
      if (!entryIds.has(resourceId) || typeof moduleAlias !== 'string' || moduleAlias.trim() === '') {
        throw new Error('Dependency ResourceBundle moduleAliases is invalid: ' + result.id)
      }
    }
  }

  return result
}

function assertStoreItems(items: readonly RuntimeStoreItem[]): void {
  const bundleIds = new Set<string>()
  const resources = new Map<string, { readonly: number; writable: number }>()

  for (const item of items) {
    if (isRuntimeResourceBundle(item)) {
      if (bundleIds.has(item.id)) throw new Error('Duplicate ResourceBundle id: ' + item.id)
      bundleIds.add(item.id)
      for (const entry of item.entries) countResource(resources, entry)
      continue
    }
    countResource(resources, item)
  }

  for (const item of items) {
    if (isRuntimeResourceBundle(item)) {
      for (const entry of item.entries) {
        if (bundleIds.has(entry.id)) throw new Error('Resource id is occupied by a ResourceBundle: ' + entry.id)
      }
    } else if (bundleIds.has(item.id)) {
      throw new Error('Resource id is occupied by a ResourceBundle: ' + item.id)
    }
  }
}

function countResource(
  resources: Map<string, { readonly: number; writable: number }>,
  resource: RuntimeResource
): void {
  const counts = resources.get(resource.id) ?? { readonly: 0, writable: 0 }
  if (resource.readonly) counts.readonly += 1
  else counts.writable += 1
  if (counts.readonly > 1 || counts.writable > 1) {
    throw new Error('Duplicate Resource version: ' + resource.id)
  }
  resources.set(resource.id, counts)
}
