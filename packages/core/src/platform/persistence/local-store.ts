import type { ResourceSeedPackage } from '../../kernel/application-types.ts'
import { resourceSeedSchemaVersion } from '../../kernel/application.ts'
import type { ResourceRecord } from '../../kernel/resources/index.ts'

export function serializeResourceSeed(records: readonly ResourceRecord[]): string {
  const resourceSeed: ResourceSeedPackage = {
    records,
    schemaVersion: resourceSeedSchemaVersion,
  }
  return JSON.stringify(resourceSeed).replace(/</g, '\\u003C')
}
