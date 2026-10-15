import { type ApplicationPluginModule, createPluginResourcePath } from '@lite-wiki/core'
import { wikiDomainServicesContributionId, wikiDomainServicesContributionType } from '@lite-wiki/wiki-domain'
import type { WikiDomainServices } from '@lite-wiki/wiki-domain/services.ts'
import { createWorkspaceUiActions } from './workspace-commands.ts'

const workspaceUiPlugin = {
  assets: [
    {
      kind: 'stylesheet',
      path: createPluginResourcePath('@lite-wiki/workspace-ui', 'main.css'),
    },
  ],
  id: '@lite-wiki/workspace-ui',
  requires: ['@lite-wiki/preview', '@lite-wiki/wiki-domain'],
  shell: true,
  version: '1.0.0',
  register(context) {
    const wikiDomain = context.contributions.get<WikiDomainServices>(
      wikiDomainServicesContributionType,
      wikiDomainServicesContributionId,
    )
    if (!wikiDomain) throw new Error('未找到 Wiki Domain 插件服务。')

    context.registerContribution(
      workspaceUiActionsContributionType,
      workspaceUiActionsContributionId,
      createWorkspaceUiActions(wikiDomain),
    )
  },
} satisfies ApplicationPluginModule

export const workspaceUiActionsContributionType = 'workspace-ui.actions'
export const workspaceUiActionsContributionId = 'default'

export type { WorkspaceUiActions } from './workspace-commands.ts'

export default workspaceUiPlugin
