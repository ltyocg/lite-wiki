import type { LiteWikiPlugin } from '@lite-wiki/core'
import documentOrganizationPlugin from '@lite-wiki/document-organization'
import wikiDomainPlugin from '@lite-wiki/wiki-domain'
import workspaceUiPlugin, {
  type WorkspaceUiActions,
  workspaceUiActionsContributionId,
  workspaceUiActionsContributionType,
} from '@lite-wiki/workspace-ui'
import assert from 'node:assert/strict'
import { PluginHost } from '../packages/core/src/kernel/plugin-host.ts'

const host = new PluginHost({})
host.register(workspaceUiPlugin)
host.register(wikiDomainPlugin)
host.register(documentOrganizationPlugin)
const previewPlugin: LiteWikiPlugin = {
  id: '@lite-wiki/preview',
  version: '1.0.0',
  register() {},
}
host.register(previewPlugin)
await host.start()

const actions = host.contributions.get<WorkspaceUiActions>(
  workspaceUiActionsContributionType,
  workspaceUiActionsContributionId,
)
assert.ok(actions)
assert.equal(host.state, 'active')

await host.stop()
assert.equal(host.contributions.get(workspaceUiActionsContributionType, workspaceUiActionsContributionId), undefined)

console.log('Workspace UI 第一方插件、Wiki Domain 依赖和服务贡献测试通过。')
