import type { ApplicationManifest } from '../../kernel/application-types.ts'
import { applicationManifestPath } from '../../kernel/application.ts'
import type { ResourceRecord } from '../../kernel/resources/index.ts'
import {
  getOrCreateGlobalSharedObjectRegistry,
  sharedObjectRegistryGlobalSymbolDescription,
} from '../../kernel/shared-objects.ts'
import { readResourceSeedRecords } from '../persistence/local-store.ts'
import { MemoryResourceStore } from '../resources/resource-store.ts'
import { setApplicationRuntimeContext } from './application-runtime-context.ts'

export type HtmlRuntimeLoaderResult = {
  componentUrls: Readonly<Record<string, string>>
}

export async function startHtmlRuntime(): Promise<HtmlRuntimeLoaderResult> {
  const sharedObjects = getOrCreateGlobalSharedObjectRegistry()
  const resourceRecords = readResourceSeedRecords()
  const resourceStore = new MemoryResourceStore(resourceRecords)
  const effectiveRecords = resourceStore
    .list()
    .flatMap((metadata) => {
      const record = resourceStore.read(metadata.id)
      return record ? [record] : []
    })
  const applicationManifest = readApplicationManifest(effectiveRecords)
  setApplicationRuntimeContext({ manifest: applicationManifest, resourceStore, sharedObjects })

  const componentUrls: Record<string, string> = {}
  const imports: Record<string, string> = {}
  const importableRecords = effectiveRecords.filter(isImportableRecord)

  for (const record of importableRecords) {
    const url = createImportableComponentUrl(record)
    componentUrls[record.id] = url
    imports[record.id] = url
    const moduleAlias = typeof record.fields.moduleAlias === 'string' ? record.fields.moduleAlias : null
    if (moduleAlias) imports[moduleAlias] = url
  }

  installImportMap(imports)
  await loadApplicationAssets(applicationManifest, effectiveRecords, componentUrls)

  return { componentUrls }
}

function readApplicationManifest(records: readonly ResourceRecord[]): ApplicationManifest {
  const manifest = records.find((record) => record.id === applicationManifestPath)
  if (!manifest || manifest.content.kind !== 'text') {
    throw new Error(`未找到应用 Manifest：${applicationManifestPath}`)
  }

  let value: ApplicationManifest
  try {
    value = JSON.parse(manifest.content.text) as ApplicationManifest
  } catch (error) {
    throw new Error(`应用 Manifest 解析失败：${applicationManifestPath}`, { cause: error })
  }
  if (value.schemaVersion !== 1) throw new Error(`不支持的应用 Manifest 版本：${value.schemaVersion}`)
  return value
}

async function loadApplicationAssets(
  manifest: ApplicationManifest,
  records: readonly ResourceRecord[],
  componentUrls: Readonly<Record<string, string>>,
): Promise<void> {
  const recordById = new Map(records.map((record) => [record.id, record]))
  for (const asset of manifest.assets) {
    const record = recordById.get(asset.path)
    const url = componentUrls[asset.path]
    if (!record || !url || record.content.kind !== 'text') throw new Error(`未找到应用资源：${asset.path}`)

    if (asset.kind === 'stylesheet') {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = url
      document.head.appendChild(link)
      continue
    }

    await loadClassicScript(url, record.content.text, asset.path)
  }
}

async function loadClassicScript(url: string, source: string, id: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    if (location.protocol === 'file:') {
      if (!source) {
        reject(new Error(`无法读取应用资源源码：${id}`))
        return
      }
      script.textContent = source
      document.head.appendChild(script)
      resolve()
      return
    }
    script.src = url
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`无法加载应用资源：${id}`))
    document.head.appendChild(script)
  })
}

function installImportMap(imports: Readonly<Record<string, string>>): void {
  const importMapElement = document.createElement('script')
  importMapElement.type = 'importmap'
  importMapElement.textContent = JSON.stringify({ imports })
  document.head.appendChild(importMapElement)
  document.head.removeChild(importMapElement)
}

function createImportableComponentUrl(record: ResourceRecord): string {
  if (record.content.kind !== 'text') throw new Error(`模块资源必须是文本：${record.id}`)
  const isCssModule = record.content.mimeType === 'text/css' && record.id.endsWith('.module.css')
  const source = isCssModule ? createCssModuleRuntimeModuleSource(record.content.text, record.id) : record.content.text
  const type = isCssModule ? 'application/javascript' : record.content.mimeType
  return URL.createObjectURL(new Blob([source], { type }))
}

function createCssModuleRuntimeModuleSource(cssText: string, moduleId: string): string {
  return `const sharedObjects = globalThis[Symbol.for(${JSON.stringify(sharedObjectRegistryGlobalSymbolDescription)})]
if (!sharedObjects) throw new Error('未找到 LiteWiki 共享对象注册表。')
const runtime = sharedObjects.get('lite-wiki.css-modules.runtime')
if (!runtime) throw new Error('未找到 LiteWiki CSS Module 运行时。')
export default runtime.createModule(${JSON.stringify(cssText)}, ${JSON.stringify(moduleId)})`
}

function isImportableRecord(record: ResourceRecord): boolean {
  return (
    record.content.kind === 'text' &&
    (record.content.mimeType === 'application/javascript' ||
      record.content.mimeType === 'application/json' ||
      record.content.mimeType === 'text/css')
  )
}
