import {
  createPluginResourcePath,
  createResourcePackageSnapshot,
  type Plugin,
  type ResourcePackageSelection,
  type ResourceRecord,
  type ResourceSnapshot,
} from '@lite-wiki/core'
import { systemMainPath } from '@lite-wiki/runtime'
import { getBarePackageName } from './dependencies.ts'
import type { BuildResourceEntry } from './resources.ts'

export type ResourcePackageBuildOptions = {
  pluginDefinitions: readonly Plugin[]
  sourcePluginIds?: ReadonlySet<string>
}

/** 将 Build Host 产物转换成 Resource Store 使用的逻辑资源记录。 */
export function toResourceRecords(entries: readonly BuildResourceEntry[]): ResourceRecord[] {
  return entries.map((entry) => ({
    id: entry.path,
    content: { mimeType: entry.type, data: entry.data },
    fields: { ...(entry.fields ?? {}) },
    variant: 'original',
    editable: false,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  }))
}

/** 将编译产物按 Core、插件和 npm 包组织成 ResourcePackageRecord；普通资源保持 loose record。 */
export function buildResourcePackageSnapshot(
  entries: readonly BuildResourceEntry[],
  options: ResourcePackageBuildOptions,
): ResourceSnapshot {
  const records = toResourceRecords(entries)
  return createResourcePackageSnapshot(records, (record) =>
    resolveResourcePackageSelection(record, options.pluginDefinitions, options.sourcePluginIds),
  )
}

function resolveResourcePackageSelection(
  record: ResourceRecord,
  pluginDefinitions: readonly Plugin[],
  sourcePluginIds: ReadonlySet<string> | undefined,
): ResourcePackageSelection | null {
  if (record.id.startsWith('$:/core/')) {
    return {
      id: '$:/core',
      package: {
        title: 'LiteWiki Core',
        entry: systemMainPath,
        visible: true,
      },
    }
  }
  const plugin = pluginDefinitions.find((candidate) => record.id.startsWith(`$:/plugins/${candidate.id}/`))
  if (plugin) {
    return {
      id: `$:/plugins/${plugin.id}`,
      package: {
        title: plugin.id,
        version: plugin.version,
        requires: plugin.requires ?? [],
        entry: createPluginResourcePath(plugin.id, sourcePluginIds?.has(plugin.id) ? 'index.ts' : 'index.js'),
        visible: true,
      },
    }
  }
  if (record.id.startsWith('$:/dependencies/')) {
    const specifier = typeof record.fields.moduleAlias === 'string' ? record.fields.moduleAlias : null
    const packageName = specifier ? getBarePackageName(specifier) : null
    if (packageName) {
      return {
        id: `$:/dependencies/${packageName}`,
        package: {
          title: packageName,
          visible: false,
        },
      }
    }
  }
  return null
}
