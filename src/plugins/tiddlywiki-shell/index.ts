import type { LiteWikiPlugin } from '../../kernel/index.ts'
import { tiddlyWikiShellPluginDefinition } from './manifest.ts'

export const tiddlyWikiShellPluginId = tiddlyWikiShellPluginDefinition.id

export function createTiddlyWikiShellPlugin(): LiteWikiPlugin {
  return {
    id: tiddlyWikiShellPluginId,
    version: tiddlyWikiShellPluginDefinition.version,
    register() {},
  }
}

export default createTiddlyWikiShellPlugin()
