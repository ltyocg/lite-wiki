import type {ApplicationPluginDefinition} from '../kernel/index.ts'
import {previewPluginDefinition} from './preview/manifest.ts'
import {wikiDomainPluginDefinition} from './wiki-domain/manifest.ts'
import {workspaceUiPluginDefinition} from './workspace-ui/manifest.ts'

export const firstPartyPluginDefinitions: readonly ApplicationPluginDefinition[] = [
  wikiDomainPluginDefinition,
  previewPluginDefinition,
  workspaceUiPluginDefinition,
]
