import type { ApplicationPluginDefinition } from '../kernel/index.ts'
import minimalShellPlugin from './minimal-shell/index.ts'
import previewPlugin from './preview/index.ts'
import tiddlyWikiShellPlugin from './tiddlywiki-shell/index.ts'
import wikiDomainPlugin from './wiki-domain/index.ts'
import workspaceUiPlugin from './workspace-ui/index.ts'

export type ApplicationPluginReference = {
  definition: ApplicationPluginDefinition
  sourceUrl: string
}

export const firstPartyPluginReferences: readonly ApplicationPluginReference[] = [
  {
    definition: wikiDomainPlugin,
    sourceUrl: new URL('./wiki-domain/index.ts', import.meta.url).href,
  },
  {
    definition: previewPlugin,
    sourceUrl: new URL('./preview/index.ts', import.meta.url).href,
  },
  {
    definition: workspaceUiPlugin,
    sourceUrl: new URL('./workspace-ui/index.ts', import.meta.url).href,
  },
]

export const availableFirstPartyPluginReferences: readonly ApplicationPluginReference[] = [
  ...firstPartyPluginReferences,
  {
    definition: minimalShellPlugin,
    sourceUrl: new URL('./minimal-shell/index.ts', import.meta.url).href,
  },
  {
    definition: tiddlyWikiShellPlugin,
    sourceUrl: new URL('./tiddlywiki-shell/index.ts', import.meta.url).href,
  },
]

export const firstPartyPluginDefinitions: readonly ApplicationPluginDefinition[] = [
  ...firstPartyPluginReferences.map(({ definition }) => definition),
]

export const availableFirstPartyPluginDefinitions: readonly ApplicationPluginDefinition[] = [
  ...availableFirstPartyPluginReferences.map(({ definition }) => definition),
]
