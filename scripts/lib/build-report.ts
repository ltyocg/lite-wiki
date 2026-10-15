import { createPluginResourcePath } from '../../src/kernel/index.ts'
import previewPlugin from '../../src/plugins/preview/index.ts'
import type { LiteWikiApplicationResources, LiteWikiModulePack, LiteWikiResourceEntry } from './types.ts'

export type LiteWikiBuildReport = {
  applicationBytes: number
  bootstrapBytes: number
  builtInResourceBytes: number
  applicationResourcesBytes: number
  contentSeedBytes: number
  modulePackBytes: number
  duplicateResourceCount: number
  htmlBytes: number
  largestModule: {
    bytes: number
    path: string
  }
  previewCompilerVendorBytes: number
  previewRuntimeBytes: number
  previewWorkerBytes: number
  totalResourceCount: number
  userComponentCount: number
  userDocumentCount: number
  userStyleCount: number
  variableCount: number
  vendorBytes: number
}

export function createLiteWikiBuildReport(options: {
  bootScript: string
  applicationResources: LiteWikiApplicationResources
  modulePack: LiteWikiModulePack
  html: string
}): LiteWikiBuildReport {
  const allModules = [...options.applicationResources.entries, ...options.modulePack.modules]
  const contentSeedEntries = allModules.filter(isContentSeed)
  const largestModule = allModules.reduce(
    (largest, entry) => {
      const bytes = byteLength(entry.text)
      return bytes > largest.bytes ? { bytes, path: entry.path } : largest
    },
    { bytes: 0, path: '' },
  )
  const previewWorkerBytes = getModuleBytes(allModules, createPluginResourcePath(previewPlugin.id, 'preview-worker.js'))
  const previewCompilerVendorBytes = getModuleBytes(
    allModules,
    createPluginResourcePath(previewPlugin.id, 'preview-compiler-vendor.js'),
  )

  return {
    applicationBytes: sumBytes(allModules.filter(isApplicationModule)),
    bootstrapBytes: byteLength(options.bootScript),
    builtInResourceBytes: sumBytes(allModules.filter(isBuiltInResource)),
    applicationResourcesBytes: byteLength(serializeJson(options.applicationResources)),
    contentSeedBytes: sumBytes(contentSeedEntries),
    modulePackBytes: byteLength(serializeJson(options.modulePack)),
    duplicateResourceCount: allModules.length - new Set(allModules.map((entry) => entry.path)).size,
    htmlBytes: byteLength(options.html),
    largestModule,
    previewCompilerVendorBytes,
    previewRuntimeBytes: previewWorkerBytes + previewCompilerVendorBytes,
    previewWorkerBytes,
    totalResourceCount: options.applicationResources.entries.length,
    userComponentCount: options.applicationResources.entries.filter(
      (entry) => entry.attributes?.resourceType === 'component',
    ).length,
    userDocumentCount: countDocumentSeeds(options.applicationResources.entries),
    userStyleCount: options.applicationResources.entries.filter((entry) => entry.attributes?.resourceType === 'style')
      .length,
    variableCount: options.applicationResources.entries.filter((entry) => entry.attributes?.resourceType === 'variable')
      .length,
    vendorBytes: sumBytes(allModules.filter((entry) => entry.path.startsWith('lw://vendor/'))),
  }
}

function getModuleBytes(entries: readonly LiteWikiResourceEntry[], path: string): number {
  const entry = entries.find((candidate) => candidate.path === path)
  return entry ? byteLength(entry.text) : 0
}

function isApplicationModule(entry: LiteWikiResourceEntry): boolean {
  return (
    entry.path.startsWith('lw://system/') &&
    (entry.type === 'application/javascript' || entry.type === 'text/javascript')
  )
}

function isBuiltInResource(entry: LiteWikiResourceEntry): boolean {
  return entry.path.startsWith('lw://system/') && !isApplicationModule(entry)
}

function isContentSeed(entry: LiteWikiResourceEntry): boolean {
  return entry.path.startsWith('lw://home/') || entry.path === 'lw://state/workspace/documents.json'
}

function countDocumentSeeds(entries: readonly LiteWikiResourceEntry[]): number {
  const documentsEntry = entries.find((entry) => entry.path === 'lw://state/workspace/documents.json')
  if (!documentsEntry) return entries.filter((entry) => entry.attributes?.resourceType === 'document').length

  try {
    const value = JSON.parse(documentsEntry.text) as { documents?: unknown }
    return Array.isArray(value.documents) ? value.documents.length : 0
  } catch {
    return 0
  }
}

function sumBytes(entries: readonly LiteWikiResourceEntry[]): number {
  return entries.reduce((total, entry) => total + byteLength(entry.text), 0)
}

function serializeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003C')
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}
