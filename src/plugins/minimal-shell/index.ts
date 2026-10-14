import type { LiteWikiPlugin } from '../../kernel/index.ts'
import { minimalShellPluginDefinition } from './manifest.ts'

export const minimalShellPluginId = minimalShellPluginDefinition.id

export function createMinimalShellPlugin(): LiteWikiPlugin {
  return {
    id: minimalShellPluginId,
    version: minimalShellPluginDefinition.version,
    register() {},
  }
}

export default createMinimalShellPlugin()
