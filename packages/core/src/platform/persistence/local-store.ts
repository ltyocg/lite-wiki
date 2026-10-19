import type { ResourceBundle } from '../../kernel/application-types.ts'
import { resourceBundleSchemaVersion } from '../../kernel/application.ts'
import type { ResourceRecord } from '../../kernel/resources/index.ts'

export function serializeResourceBundle(records: readonly ResourceRecord[]): string {
  const resourceBundle: ResourceBundle = {
    records,
    schemaVersion: resourceBundleSchemaVersion,
  }
  return JSON.stringify(resourceBundle).replace(/</g, '\\u003C')
}
