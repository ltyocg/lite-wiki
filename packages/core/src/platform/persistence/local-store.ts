import {
  type ApplicationResourceEntry,
  applicationResourcesSchemaVersion,
  applicationResourcesStoreName,
  applicationStateSchemaVersion,
  applicationStateStoreName,
} from '../../kernel/index.ts'
import { readHtmlJsonStore } from '../html.ts'

export type { ApplicationResourceEntry } from '../../kernel/index.ts'

export function readApplicationResourceEntries(): ApplicationResourceEntry[] {
  return readApplicationStoreEntries(
    applicationResourcesStoreName,
    applicationResourcesSchemaVersion,
    'LiteWiki 应用资源包',
  )
}

export function readApplicationStateEntries(): ApplicationResourceEntry[] {
  return readApplicationStoreEntries(applicationStateStoreName, applicationStateSchemaVersion, 'LiteWiki 应用状态')
}

export function serializeApplicationState(entries: readonly ApplicationResourceEntry[]): string {
  return serializeApplicationStore(entries, applicationStateSchemaVersion)
}

function readApplicationStoreEntries(
  storeName: string,
  schemaVersion: number,
  label: string,
): ApplicationResourceEntry[] {
  const candidate = readHtmlJsonStore<{ entries?: unknown; schemaVersion?: unknown }>(storeName, schemaVersion, label)
  if (candidate.schemaVersion !== schemaVersion || !Array.isArray(candidate.entries)) {
    throw new Error(`${label}内容无效。`)
  }
  return candidate.entries as ApplicationResourceEntry[]
}

function serializeApplicationStore(entries: readonly ApplicationResourceEntry[], schemaVersion: number): string {
  return JSON.stringify({ entries, schemaVersion }).replace(/</g, '\\u003C')
}
