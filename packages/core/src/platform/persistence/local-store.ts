import type { ResourceBundle } from '../../kernel/application-types.ts'
import type { ResourceRecord } from '../../kernel/resources/index.ts'

export function serializeResourceBundle(records: readonly ResourceRecord[]): string {
  const resourceBundle: ResourceBundle = {
    records,
  }
  return JSON.stringify(resourceBundle).replace(/</g, '\\u003C')
}
