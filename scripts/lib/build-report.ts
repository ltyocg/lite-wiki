import {
  createPluginResourcePath,
  flattenResourcePackageSnapshot,
  isTextMimeType,
  type ResourceRecord,
  type ResourceSnapshot,
} from '@lite-wiki/core'
import previewPlugin from '@lite-wiki/preview'

export type LiteWikiBuildReport = {
  applicationBytes: number
  bootstrapBytes: number
  builtInResourceBytes: number
  contentBundleBytes: number
  duplicateResourceCount: number
  htmlBytes: number
  largestModule: {
    bytes: number
    path: string
  }
  previewCompilerVendorBytes: number
  previewRuntimeBytes: number
  previewWorkerBytes: number
  resourcePackageSnapshotBytes: number
  totalResourceCount: number
  userComponentCount: number
  userDocumentCount: number
  userStyleCount: number
  variableCount: number
  vendorBytes: number
}

export function createLiteWikiBuildReport(options: {
  bootScript: string
  resourceSnapshot: ResourceSnapshot
  html: string
}): LiteWikiBuildReport {
  const records = flattenResourcePackageSnapshot(options.resourceSnapshot)
  const contentBundleRecords = records.filter(isContentBundle)
  const largestModule = records.reduce(
    (largest, record) => {
      const bytes = getRecordBytes(record)
      return bytes > largest.bytes ? { bytes, path: record.id } : largest
    },
    { bytes: 0, path: '' },
  )
  const previewWorkerBytes = getRecordBytesById(
    records,
    createPluginResourcePath(previewPlugin.id, 'preview-worker.js'),
  )
  const previewCompilerVendorBytes = getRecordBytesById(
    records,
    createPluginResourcePath(previewPlugin.id, 'preview-compiler-vendor.js'),
  )

  return {
    applicationBytes: sumBytes(records.filter(isApplicationModule)),
    bootstrapBytes: byteLength(options.bootScript),
    builtInResourceBytes: sumBytes(records.filter(isBuiltInResource)),
    contentBundleBytes: sumBytes(contentBundleRecords),
    duplicateResourceCount: records.length - new Set(records.map((record) => record.id)).size,
    htmlBytes: byteLength(options.html),
    largestModule,
    previewCompilerVendorBytes,
    previewRuntimeBytes: previewWorkerBytes + previewCompilerVendorBytes,
    previewWorkerBytes,
    resourcePackageSnapshotBytes: byteLength(serializeJson(options.resourceSnapshot)),
    totalResourceCount: records.length,
    userComponentCount: records.filter((record) => record.fields.resourceType === 'component').length,
    userDocumentCount: countDocumentBundles(records),
    userStyleCount: records.filter((record) => record.fields.resourceType === 'style').length,
    variableCount: records.filter((record) => record.fields.resourceType === 'variable').length,
    vendorBytes: sumBytes(records.filter((record) => record.id.startsWith('$:/dependencies/'))),
  }
}

function getRecordBytesById(records: readonly ResourceRecord[], id: string): number {
  const record = records.find((candidate) => candidate.id === id)
  return record ? getRecordBytes(record) : 0
}

function getRecordBytes(record: ResourceRecord): number {
  return isTextMimeType(record.content.mimeType)
    ? byteLength(record.content.data)
    : getBase64ByteLength(record.content.data)
}

/** base64 字符串的解码后字节数；按编码长度推算，避免为了统计而完整解码。 */
function getBase64ByteLength(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return Math.floor((data.length * 3) / 4) - padding
}

function isApplicationModule(record: ResourceRecord): boolean {
  return (
    (record.id.startsWith('$:/core/') || record.id.startsWith('$:/plugins/')) &&
    isExecutableModuleMimeType(record.content.mimeType)
  )
}

function isExecutableModuleMimeType(mimeType: string): boolean {
  return ['application/javascript', 'text/javascript', 'text/typescript', 'text/tsx', 'text/jsx'].includes(mimeType)
}

function isBuiltInResource(record: ResourceRecord): boolean {
  return (record.id.startsWith('$:/core/') || record.id.startsWith('$:/plugins/')) && !isApplicationModule(record)
}

function isContentBundle(record: ResourceRecord): boolean {
  return ['component', 'document', 'style', 'variable'].includes(String(record.fields.resourceType ?? ''))
}

function countDocumentBundles(records: readonly ResourceRecord[]): number {
  return records.filter((record) => record.fields.resourceType === 'document').length
}

function sumBytes(records: readonly ResourceRecord[]): number {
  return records.reduce((total, record) => total + getRecordBytes(record), 0)
}

function serializeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003C')
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}
