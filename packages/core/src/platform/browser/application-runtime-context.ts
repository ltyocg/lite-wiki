import { readRuntimeBridge, readRuntimeEnvironment, type RuntimeModuleLoader } from '@lite-wiki/runtime'
import type { ApplicationManifest } from '../../kernel/application-types.ts'
import { applicationManifestPath } from '../../kernel/application.ts'
import type { ResourceRecord, ResourceStore } from '../../kernel/resources/index.ts'
import { MemoryResourceStore } from '../resources/resource-store.ts'

export type ApplicationRuntimeContext = {
  manifest: ApplicationManifest
  resourceStore: ResourceStore
  runtimeModuleLoader: RuntimeModuleLoader
}

let applicationRuntimeContext: ApplicationRuntimeContext | undefined

export function getApplicationRuntimeContext(): ApplicationRuntimeContext {
  if (!applicationRuntimeContext) applicationRuntimeContext = createApplicationRuntimeContext()
  return applicationRuntimeContext
}

function createApplicationRuntimeContext(): ApplicationRuntimeContext {
  const bridge = readRuntimeBridge()
  const resourceStore = new MemoryResourceStore(readResourceRecords(bridge.records))
  const effectiveRecords = resourceStore.readRecords()
  const manifest = readApplicationManifest(effectiveRecords)
  const runtimeModuleLoader = readRuntimeEnvironment().loader
  return { manifest, resourceStore, runtimeModuleLoader }
}

function readResourceRecords(records: readonly unknown[]) {
  return records.map((value, index) => {
    if (!value || typeof value !== 'object') {
      throw new Error(`Runtime Bridge 第 ${index + 1} 条资源记录无效。`)
    }
    return value as ResourceRecord
  })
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
  return value
}
