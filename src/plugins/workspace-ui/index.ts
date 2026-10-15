import type { ApplicationPluginModule } from '../../kernel/index.ts'
import { createPluginResourcePath } from '../../kernel/resources/resource-address.ts'
import { wikiDomainServicesContributionId, wikiDomainServicesContributionType } from '../wiki-domain/index.ts'
import type { WikiDomainServices } from '../wiki-domain/services.ts'
import { createWorkspaceUiActions } from './workspace-commands.ts'

const workspaceUiPlugin = {
  assets: [
    {
      kind: 'stylesheet',
      path: createPluginResourcePath('@lite-wiki/workspace-ui', 'main.css'),
    },
  ],
  dependencies: {
    '@zag-js/editable': '^1.45.0',
    '@zag-js/react': '^1.45.0',
    '@zag-js/select': '^1.45.0',
    '@zag-js/tree-view': '^1.45.0',
    clsx: '^2.1.1',
    'github-markdown-css': '^5.9.0',
    i18next: '^26.4.3',
    'lucide-react': '^1.55.0',
    'modern-normalize': '^3.0.1',
    react: '^19.3.0',
    'react-dom': '^19.3.0',
    'react-error-boundary': '^6.1.6',
    'react-i18next': '^17.0.16',
  },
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
