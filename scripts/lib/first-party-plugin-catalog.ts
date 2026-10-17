import type { ApplicationPluginDefinition } from '@lite-wiki/core/build'
import cssModulesPlugin from '@lite-wiki/css-modules'
import documentOrganizationPlugin from '@lite-wiki/document-organization'
import minimalShellPlugin from '@lite-wiki/minimal-shell'
import previewPlugin from '@lite-wiki/preview'
import tiddlyWikiShellPlugin from '@lite-wiki/tiddlywiki-shell'
import wikiDomainPlugin from '@lite-wiki/wiki-domain'
import workspaceUiPlugin from '@lite-wiki/workspace-ui'

export type ApplicationPluginReference = {
  definition: ApplicationPluginDefinition
  sourceUrl: string
}

export const firstPartyPluginReferences: readonly ApplicationPluginReference[] = [
  {
    definition: cssModulesPlugin,
    sourceUrl: new URL('../../plugins/css-modules/src/index.ts', import.meta.url).href,
  },
  {
    definition: wikiDomainPlugin,
    sourceUrl: new URL('../../plugins/wiki-domain/src/index.ts', import.meta.url).href,
  },
  {
    definition: documentOrganizationPlugin,
    sourceUrl: new URL('../../plugins/document-organization/src/index.ts', import.meta.url).href,
  },
  {
    definition: previewPlugin,
    sourceUrl: new URL('../../plugins/preview/src/index.ts', import.meta.url).href,
  },
  {
    definition: workspaceUiPlugin,
    sourceUrl: new URL('../../plugins/workspace-ui/src/index.ts', import.meta.url).href,
  },
]

export const availableFirstPartyPluginReferences: readonly ApplicationPluginReference[] = [
  ...firstPartyPluginReferences,
  {
    definition: minimalShellPlugin,
    sourceUrl: new URL('../../plugins/minimal-shell/src/index.ts', import.meta.url).href,
  },
  {
    definition: tiddlyWikiShellPlugin,
    sourceUrl: new URL('../../plugins/tiddlywiki-shell/src/index.ts', import.meta.url).href,
  },
]

export const firstPartyPluginDefinitions: readonly ApplicationPluginDefinition[] = [
  ...firstPartyPluginReferences.map(({ definition }) => definition),
]

export const availableFirstPartyPluginDefinitions: readonly ApplicationPluginDefinition[] = [
  ...availableFirstPartyPluginReferences.map(({ definition }) => definition),
]
