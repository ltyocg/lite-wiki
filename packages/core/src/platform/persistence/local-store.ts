import {
  type ApplicationResourceEntry,
  applicationResourcesSchemaVersion,
  applicationResourcesStoreName,
} from '../../kernel/index.ts'
import { readHtmlJsonStore } from '../html.ts'

export type { ApplicationResourceEntry } from '../../kernel/index.ts'

export function readApplicationResourceEntries(): ApplicationResourceEntry[] {
  const candidate = readHtmlJsonStore<{ entries?: unknown; schemaVersion?: unknown }>(
    applicationResourcesStoreName,
    applicationResourcesSchemaVersion,
    'LiteWiki 应用资源包',
  )
  if (candidate.schemaVersion !== applicationResourcesSchemaVersion || !Array.isArray(candidate.entries)) {
    throw new Error('LiteWiki 应用资源包内容无效。')
  }
  return candidate.entries as ApplicationResourceEntry[]
}

export function serializeApplicationResources(entries: readonly ApplicationResourceEntry[]): string {
  return JSON.stringify({ entries, schemaVersion: applicationResourcesSchemaVersion }).replace(/</g, '\\u003C')
}
