import {
  createPluginResourcePath,
  flattenStoreItems,
  isPluginResourceBundle,
  isTextMimeType,
  type Resource,
  type StoreItem
} from '@lite-wiki/core'
import { readFileSync } from 'node:fs'

const previewPluginId = (
  JSON.parse(readFileSync(new URL('../../plugins/preview/package.json', import.meta.url), 'utf8')) as { name: string }
).name

export type LiteWikiBuildReport = {
  applicationBytes: number
  bootstrapBytes: number
  builtInResourceBytes: number
  contentBundleBytes: number
  contentHandlerBytes: number
  duplicateResourceCount: number
  htmlBytes: number
  largestModule: {
    bytes: number
    path: string
  }
  previewRuntimeBytes: number
  previewWorkerBytes: number
  resourceBundleSnapshotBytes: number
  totalResourceCount: number
  userComponentCount: number
  userDocumentCount: number
  userStyleCount: number
  vendorBytes: number
}

export function createLiteWikiBuildReport(options: {
  bootScript: string
  resourceItems: readonly StoreItem[]
  html: string
}): LiteWikiBuildReport {
  const records = flattenStoreItems(options.resourceItems)
  const contentBundleRecords = records.filter(isContentBundle)
  const largestModule = records.reduce(
    (largest, record) => {
      const bytes = getRecordBytes(record)
      return bytes > largest.bytes ? { bytes, path: record.id } : largest
    },
    { bytes: 0, path: '' }
  )
  const previewManifest = options.resourceItems.find(
    (item) =>
      'bundleType' in item &&
      item.bundleType === 'plugin' &&
      'manifest' in item &&
      (item.manifest as { id: string }).id === previewPluginId
  ) as import('@lite-wiki/core').PluginResourceBundle | undefined
  const previewRuntimeModuleBytes = (
    previewManifest?.manifest.workers.flatMap((worker) => worker.modules ?? []) ?? []
  ).reduce((total, id) => total + getRecordBytesById(records, id), 0)
  const previewWorkerBytes = getRecordBytesById(records, createPluginResourcePath(previewPluginId, 'preview-worker.js'))
  // 内容编译 handler 经 Preview Worker 加载，不进入应用模块图；单独计量，避免口径混入 applicationBytes。
  const contentHandlerModuleIds = new Set(
    options.resourceItems.flatMap((item) =>
      'bundleType' in item && isPluginResourceBundle(item)
        ? (item.manifest.contentTypes ?? []).map((entry) => entry.module)
        : []
    )
  )
  const contentHandlerBytes = [...contentHandlerModuleIds].reduce(
    (total, id) => total + getRecordBytesById(records, id),
    0
  )

  return {
    applicationBytes: sumBytes(
      records.filter((record) => isApplicationModule(record) && !contentHandlerModuleIds.has(record.id))
    ),
    bootstrapBytes: byteLength(options.bootScript),
    builtInResourceBytes: sumBytes(records.filter(isBuiltInResource)),
    contentBundleBytes: sumBytes(contentBundleRecords),
    contentHandlerBytes,
    duplicateResourceCount: records.length - new Set(records.map((record) => record.id)).size,
    htmlBytes: byteLength(options.html),
    largestModule,
    previewRuntimeBytes: previewWorkerBytes + previewRuntimeModuleBytes,
    previewWorkerBytes,
    resourceBundleSnapshotBytes: byteLength(serializeJson(options.resourceItems)),
    totalResourceCount: records.length,
    userComponentCount: records.filter((record) => record.fields.resourceType === 'component').length,
    userDocumentCount: countDocumentBundles(records),
    userStyleCount: records.filter((record) => record.fields.resourceType === 'style').length,
    vendorBytes: sumBytes(records.filter((record) => record.id.startsWith('$:/dependencies/')))
  }
}

function getRecordBytesById(records: readonly Resource[], id: string): number {
  const record = records.find((candidate) => candidate.id === id)
  return record ? getRecordBytes(record) : 0
}

function getRecordBytes(record: Resource): number {
  return isTextMimeType(record.content.mimeType)
    ? byteLength(record.content.data)
    : getBase64ByteLength(record.content.data)
}

/** base64 字符串的解码后字节数；按编码长度推算，避免为了统计而完整解码。 */
function getBase64ByteLength(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return Math.floor((data.length * 3) / 4) - padding
}

function isApplicationModule(record: Resource): boolean {
  return (
    (record.id.startsWith('$:/core/') || record.id.startsWith('$:/plugins/')) &&
    isExecutableModuleMimeType(record.content.mimeType)
  )
}

function isExecutableModuleMimeType(mimeType: string): boolean {
  return ['application/javascript', 'text/typescript', 'text/tsx', 'text/jsx'].includes(mimeType)
}

function isBuiltInResource(record: Resource): boolean {
  return (record.id.startsWith('$:/core/') || record.id.startsWith('$:/plugins/')) && !isApplicationModule(record)
}

function isContentBundle(record: Resource): boolean {
  return ['component', 'document', 'style'].includes(String(record.fields.resourceType ?? ''))
}

function countDocumentBundles(records: readonly Resource[]): number {
  return records.filter((record) => record.fields.resourceType === 'document').length
}

function sumBytes(records: readonly Resource[]): number {
  return records.reduce((total, record) => total + getRecordBytes(record), 0)
}

function serializeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003C')
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}
