import type { ResourceSeedPackage } from '../../kernel/application-types.ts'
import { resourceSeedSchemaVersion, resourceSeedStoreName } from '../../kernel/application.ts'
import type { ResourceRecord } from '../../kernel/resources/index.ts'
import { readHtmlJsonStore } from '../html.ts'

export function readResourceSeedRecords(): ResourceRecord[] {
  const candidate = readHtmlJsonStore<ResourceSeedPackage>(resourceSeedStoreName, 'LiteWiki Resource Seed')
  if (candidate.schemaVersion !== resourceSeedSchemaVersion || !Array.isArray(candidate.records)) {
    throw new Error('LiteWiki Resource Seed 内容无效。')
  }
  return candidate.records as ResourceRecord[]
}

export function serializeResourceSeed(records: readonly ResourceRecord[]): string {
  return JSON.stringify({ records, schemaVersion: resourceSeedSchemaVersion }).replace(/</g, '\\u003C')
}
