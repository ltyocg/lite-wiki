export type { ResourceAddress, ResourceHost } from './resource-address.ts'
export {
  createHostedResourceUri,
  createPluginResourcePath,
  getResourcePath,
  parseResourceUri,
} from './resource-address.ts'

export type { ResolvedResource } from './resource-resolver.ts'
export { resolveResourceReference } from './resource-resolver.ts'

export type {
  ResourceAttributes,
  ResourceChange,
  ResourceContent,
  ResourceEvent,
  ResourceListener,
  ResourceMetadata,
  ResourceQuery,
  ResourceRecordMetadata,
  ResourceResolution,
  ResourceStore,
} from './resource-types.ts'
