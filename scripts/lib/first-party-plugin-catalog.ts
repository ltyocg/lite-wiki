import type { Plugin } from '@lite-wiki/core'
import cssModulesPlugin from '@lite-wiki/css-modules'
import documentOrganizationPlugin from '@lite-wiki/document-organization'
import loadingPlugin from '@lite-wiki/loading'
import minimalShellPlugin from '@lite-wiki/minimal-shell'
import noscriptPlugin from '@lite-wiki/noscript'
import previewPlugin from '@lite-wiki/preview'
import reactRefreshTransformPlugin from '@lite-wiki/react-refresh-transform'
import tiddlyWikiShellPlugin from '@lite-wiki/tiddlywiki-shell'
import wikiDomainPlugin from '@lite-wiki/wiki-domain'
import workspaceUiPlugin from '@lite-wiki/workspace-ui'

export type ApplicationPluginReference = {
  definition: Plugin
  sourceUrl: string
}

export const firstPartyPluginReferences: readonly ApplicationPluginReference[] = [
  {
    definition: loadingPlugin,
    sourceUrl: new URL('../../plugins/loading/src/index.ts', import.meta.url).href,
  },
  {
    definition: noscriptPlugin,
    sourceUrl: new URL('../../plugins/noscript/src/index.ts', import.meta.url).href,
  },
  {
    definition: cssModulesPlugin,
    sourceUrl: new URL('../../plugins/css-modules/src/index.ts', import.meta.url).href
  },
  {
    definition: wikiDomainPlugin,
    sourceUrl: new URL('../../plugins/wiki-domain/src/index.ts', import.meta.url).href
  },
  {
    definition: documentOrganizationPlugin,
    sourceUrl: new URL('../../plugins/document-organization/src/index.ts', import.meta.url).href
  },
  {
    definition: reactRefreshTransformPlugin,
    sourceUrl: new URL('../../plugins/react-refresh-transform/src/index.ts', import.meta.url).href,
  },
  {
    definition: previewPlugin,
    sourceUrl: new URL('../../plugins/preview/src/index.ts', import.meta.url).href
  },
  {
    definition: workspaceUiPlugin,
    sourceUrl: new URL('../../plugins/workspace-ui/src/index.ts', import.meta.url).href
  }
]

export const availableFirstPartyPluginReferences: readonly ApplicationPluginReference[] = [
  ...firstPartyPluginReferences,
  {
    definition: minimalShellPlugin,
    sourceUrl: new URL('../../plugins/minimal-shell/src/index.ts', import.meta.url).href
  },
  {
    definition: tiddlyWikiShellPlugin,
    sourceUrl: new URL('../../plugins/tiddlywiki-shell/src/index.ts', import.meta.url).href
  }
]

export const firstPartyPluginDefinitions: readonly Plugin[] = [
  ...firstPartyPluginReferences.map(({ definition }) => definition)
]

export const availableFirstPartyPluginDefinitions: readonly Plugin[] = [
  ...availableFirstPartyPluginReferences.map(({ definition }) => definition)
]
