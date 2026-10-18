import { readRuntimeBridge } from '@lite-wiki/runtime-bridge'
import type { ApplicationManifest } from '../../kernel/application-types.ts'
import { applicationManifestPath, resourceSeedSchemaVersion } from '../../kernel/application.ts'
import type { ResourceStore } from '../../kernel/resources/index.ts'
import { getOrCreateGlobalSharedObjectRegistry, type SharedObjectRegistry } from '../../kernel/shared-objects.ts'
import { MemoryResourceStore } from '../resources/resource-store.ts'
import {
  createRuntimeModuleLoader,
  type RuntimeModuleLoader,
  type RuntimeResourceCatalog,
  type RuntimeResourceRecord,
} from '../runtime-loader.ts'

export type ApplicationRuntimeContext = {
  manifest: ApplicationManifest
  resourceStore: ResourceStore
  runtimeModuleLoader: RuntimeModuleLoader
  sharedObjects: SharedObjectRegistry
}

let applicationRuntimeContext: ApplicationRuntimeContext | undefined

export function getApplicationRuntimeContext(): ApplicationRuntimeContext {
  if (!applicationRuntimeContext) applicationRuntimeContext = createApplicationRuntimeContext()
  return applicationRuntimeContext
}

function createApplicationRuntimeContext(): ApplicationRuntimeContext {
  const bridge = readRuntimeBridge()
  if (bridge.schemaVersion !== resourceSeedSchemaVersion) {
    throw new Error(`不支持的 Runtime Bridge 版本：${bridge.schemaVersion}`)
  }

  const resourceStore = new MemoryResourceStore(readResourceRecords(bridge.records))
  const effectiveRecords = resourceStore.readRecords()
  const manifest = readApplicationManifest(effectiveRecords)
  const runtimeModuleLoader = createRuntimeModuleLoader(createResourceCatalog(resourceStore))
  const sharedObjects = getOrCreateGlobalSharedObjectRegistry()
  return { manifest, resourceStore, runtimeModuleLoader, sharedObjects }
}

function createResourceCatalog(resourceStore: ResourceStore): RuntimeResourceCatalog {
  return {
    list() {
      return resourceStore.readRecords().flatMap((record) => {
        const runtimeRecord = toRuntimeResourceRecord(record)
        return runtimeRecord ? [runtimeRecord] : []
      })
    },
    read(id) {
      return toRuntimeResourceRecord(resourceStore.read(id))
    },
  }
}

function toRuntimeResourceRecord(
  record: import('../../kernel/resources/index.ts').ResourceRecord | null,
): RuntimeResourceRecord | null {
  if (!record || record.content.kind !== 'text') return null
  return { ...record, content: record.content }
}

function readResourceRecords(records: readonly unknown[]) {
  return records.map((value, index) => {
    if (!value || typeof value !== 'object') {
      throw new Error(`Runtime Bridge 第 ${index + 1} 条资源记录无效。`)
    }
    return value as import('../../kernel/resources/index.ts').ResourceRecord
  })
}

function readApplicationManifest(
  records: readonly import('../../kernel/resources/index.ts').ResourceRecord[],
): ApplicationManifest {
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
