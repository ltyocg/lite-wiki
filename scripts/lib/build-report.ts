import type {LiteWikiComponent, LiteWikiDependencyStore} from './types.ts'

export type LiteWikiBuildReport = {
  applicationBytes: number
  bootstrapBytes: number
  builtInResourceBytes: number
  componentsStoreBytes: number
  contentSeedBytes: number
  dependenciesStoreBytes: number
  duplicateResourceCount: number
  htmlBytes: number
  largestModule: {
    bytes: number
    path: string
  }
  previewCompilerVendorBytes: number
  previewRuntimeBytes: number
  previewWorkerBytes: number
  totalComponentCount: number
  userComponentCount: number
  userDocumentCount: number
  userStyleCount: number
  variableCount: number
  vendorBytes: number
}

export function createLiteWikiBuildReport(options: {
  bootScript: string
  components: LiteWikiComponent[]
  dependencies: LiteWikiDependencyStore
  html: string
}): LiteWikiBuildReport {
  const allModules = [...options.components, ...options.dependencies.modules]
  const contentSeedEntries = allModules.filter(isContentSeed)
  const largestModule = allModules.reduce(
    (largest, entry) => {
      const bytes = byteLength(entry.text)
      return bytes > largest.bytes ? { bytes, path: entry.path } : largest
    },
    { bytes: 0, path: '' },
  )
  const previewWorkerBytes = getModuleBytes(allModules, 'lw://system/plugins/preview/preview-worker.js')
  const previewCompilerVendorBytes = getModuleBytes(
    allModules,
    'lw://system/plugins/preview/preview-compiler-vendor.js',
  )

  return {
    applicationBytes: sumBytes(allModules.filter(isApplicationModule)),
    bootstrapBytes: byteLength(options.bootScript),
    builtInResourceBytes: sumBytes(allModules.filter(isBuiltInResource)),
    componentsStoreBytes: byteLength(serializeJson(options.components)),
    contentSeedBytes: sumBytes(contentSeedEntries),
    dependenciesStoreBytes: byteLength(serializeJson(options.dependencies)),
    duplicateResourceCount: allModules.length - new Set(allModules.map((entry) => entry.path)).size,
    htmlBytes: byteLength(options.html),
    largestModule,
    previewCompilerVendorBytes,
    previewRuntimeBytes: previewWorkerBytes + previewCompilerVendorBytes,
    previewWorkerBytes,
    totalComponentCount: options.components.length,
    userComponentCount: options.components.filter((entry) => entry.path.startsWith('lw://component/')).length,
    userDocumentCount: countDocumentSeeds(options.components),
    userStyleCount: options.components.filter((entry) => entry.path.startsWith('lw://style/')).length,
    variableCount: options.components.filter((entry) => entry.path.startsWith('lw://variable/')).length,
    vendorBytes: sumBytes(allModules.filter((entry) => entry.path.startsWith('lw://vendor/'))),
  }
}

function getModuleBytes(entries: readonly LiteWikiComponent[], path: string): number {
  const entry = entries.find((candidate) => candidate.path === path)
  return entry ? byteLength(entry.text) : 0
}

function isApplicationModule(entry: LiteWikiComponent): boolean {
  return (
    (entry.path.startsWith('lw://system/') || entry.path.startsWith('lw://shadow/')) &&
    (entry.type === 'application/javascript' || entry.type === 'text/javascript')
  )
}

function isBuiltInResource(entry: LiteWikiComponent): boolean {
  return (entry.path.startsWith('lw://system/') || entry.path.startsWith('lw://shadow/')) && !isApplicationModule(entry)
}

function isContentSeed(entry: LiteWikiComponent): boolean {
  return (
    entry.path.startsWith('lw://document/') ||
    entry.path.startsWith('lw://component/') ||
    entry.path.startsWith('lw://style/') ||
    entry.path.startsWith('lw://variable/') ||
    entry.path === 'lw://system/workspace/documents.json'
  )
}

function countDocumentSeeds(entries: readonly LiteWikiComponent[]): number {
  const documentsEntry = entries.find((entry) => entry.path === 'lw://system/workspace/documents.json')
  if (!documentsEntry) return entries.filter((entry) => entry.path.startsWith('lw://document/')).length

  try {
    const value = JSON.parse(documentsEntry.text) as { documents?: unknown }
    return Array.isArray(value.documents) ? value.documents.length : 0
  } catch {
    return 0
  }
}

function sumBytes(entries: readonly LiteWikiComponent[]): number {
  return entries.reduce((total, entry) => total + byteLength(entry.text), 0)
}

function serializeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003C')
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}
