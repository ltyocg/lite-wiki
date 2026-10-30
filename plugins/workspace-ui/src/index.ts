import { createPluginResourcePath, type Plugin } from '@lite-wiki/core'
import { documentOrganizationServices } from '@lite-wiki/document-organization/api'
import { wikiDomainServices } from '@lite-wiki/wiki-domain/api'
import { createWorkspaceUiActions } from './workspace-commands.ts'

const workspaceUiPlugin = {
  assets: [
    {
      kind: 'stylesheet',
      path: createPluginResourcePath('@lite-wiki/workspace-ui', 'main.css')
    }
  ],
  id: '@lite-wiki/workspace-ui',
  requires: [
    '@lite-wiki/document-organization',
    '@lite-wiki/preview',
    '@lite-wiki/react-refresh-transform',
    '@lite-wiki/wiki-domain',
  ],
  shell: true,
  version: '1.0.0',
  register(context) {
    context.registerContribution(
      workspaceUiActionsContributionKey,
      createWorkspaceUiActions({ documentOrganization: documentOrganizationServices, wikiDomain: wikiDomainServices })
    )
  }
} satisfies Plugin

export const workspaceUiActionsContributionKey = 'workspace-ui.actions'

export type { WorkspaceUiActions } from './workspace-commands.ts'

export default workspaceUiPlugin
