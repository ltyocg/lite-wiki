import type { ApplicationManifest } from '../../kernel/application-types.ts'
import type { ResourceStore } from '../../kernel/resources/index.ts'
import {
  defineSharedObjectKey,
  getGlobalSharedObjectRegistry,
  getOrCreateGlobalSharedObjectRegistry,
  type SharedObjectRegistry,
} from '../../kernel/shared-objects.ts'

export type ApplicationRuntimeContext = {
  manifest: ApplicationManifest
  resourceStore: ResourceStore
  sharedObjects: SharedObjectRegistry
}

const applicationRuntimeContextSharedObjectKey = defineSharedObjectKey<ApplicationRuntimeContext>(
  'lite-wiki.application-runtime-context',
)

export function setApplicationRuntimeContext(context: ApplicationRuntimeContext): void {
  getOrCreateGlobalSharedObjectRegistry().set(applicationRuntimeContextSharedObjectKey, context)
}

export function getApplicationRuntimeContext(): ApplicationRuntimeContext {
  return getGlobalSharedObjectRegistry().require(applicationRuntimeContextSharedObjectKey)
}
