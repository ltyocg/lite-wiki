import type { ApplicationPluginDefinition } from '../kernel/index.ts'
import { minimalShellPluginDefinition } from './minimal-shell/manifest.ts'
import { previewPluginDefinition } from './preview/manifest.ts'
import { tiddlyWikiShellPluginDefinition } from './tiddlywiki-shell/manifest.ts'
import { wikiDomainPluginDefinition } from './wiki-domain/manifest.ts'
import { workspaceUiPluginDefinition } from './workspace-ui/manifest.ts'

export const firstPartyPluginDefinitions: readonly ApplicationPluginDefinition[] = [
  wikiDomainPluginDefinition,
  previewPluginDefinition,
  workspaceUiPluginDefinition,
]

export const availableFirstPartyPluginDefinitions: readonly ApplicationPluginDefinition[] = [
  ...firstPartyPluginDefinitions,
  minimalShellPluginDefinition,
  tiddlyWikiShellPluginDefinition,
]
