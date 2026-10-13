import type {LiteWikiPlugin} from '../../kernel/index.ts'
import {wikiDomainServicesContributionId, wikiDomainServicesContributionType} from '../wiki-domain/index.ts'
import type {WikiDomainServices} from '../wiki-domain/services.ts'
import {workspaceUiPluginDefinition} from './manifest.ts'
import {createWorkspaceUiCommands} from './workspace-commands.ts'

export const workspaceUiPluginId = workspaceUiPluginDefinition.id
export const workspaceUiCommandsContributionType = 'workspace-ui.commands'
export const workspaceUiCommandsContributionId = 'default'

export function createWorkspaceUiPlugin(): LiteWikiPlugin {
  return {
    id: workspaceUiPluginId,
    version: workspaceUiPluginDefinition.version,
    requires: workspaceUiPluginDefinition.requires,
    register(context) {
      const wikiDomain = context.contributions.get<WikiDomainServices>(
        wikiDomainServicesContributionType,
        wikiDomainServicesContributionId,
      )
      if (!wikiDomain) throw new Error('未找到 Wiki Domain 插件服务。')

      context.registerContribution(
        workspaceUiCommandsContributionType,
        workspaceUiCommandsContributionId,
        createWorkspaceUiCommands(wikiDomain),
      )
    },
  }
}

export type { WorkspaceUiCommands } from './workspace-commands.ts'

export default createWorkspaceUiPlugin()
