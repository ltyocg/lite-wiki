import {
  type ApplicationResourceEntry,
  applicationResourcesSchemaVersion,
  applicationResourcesStoreName,
} from '../../kernel/index.ts'

export type { ApplicationResourceEntry } from '../../kernel/index.ts'

export function readApplicationResourceEntries(): ApplicationResourceEntry[] {
  const scriptElement = [...document.scripts].find(
    (element) => element.type === 'application/json' && element.dataset.liteWikiStore === applicationResourcesStoreName,
  )

  if (!scriptElement) throw new Error('未找到 LiteWiki 应用资源包，无法读取本地内容种子。')
  if (scriptElement.dataset.schemaVersion !== String(applicationResourcesSchemaVersion)) {
    throw new Error(`不支持的 LiteWiki 应用资源包版本：${scriptElement.dataset.schemaVersion ?? 'unknown'}`)
  }

  const parsedValue = JSON.parse(scriptElement.textContent ?? '{}') as unknown
  if (!parsedValue || typeof parsedValue !== 'object') throw new Error('LiteWiki 应用资源包格式无效。')
  const candidate = parsedValue as { entries?: unknown; schemaVersion?: unknown }
  if (candidate.schemaVersion !== applicationResourcesSchemaVersion || !Array.isArray(candidate.entries)) {
    throw new Error('LiteWiki 应用资源包内容无效。')
  }
  return candidate.entries as ApplicationResourceEntry[]
}

export function serializeApplicationResources(entries: readonly ApplicationResourceEntry[]): string {
  return JSON.stringify({ entries, schemaVersion: applicationResourcesSchemaVersion }).replace(/</g, '\\u003C')
}
