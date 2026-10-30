import { type Plugin, PluginHost } from '@lite-wiki/core'
import documentOrganizationPlugin from '@lite-wiki/document-organization'
import wikiDomainPlugin from '@lite-wiki/wiki-domain'
import workspaceUiPlugin, { type WorkspaceUiActions, workspaceUiActionsContributionKey } from '@lite-wiki/workspace-ui'
import assert from 'node:assert/strict'

const host = new PluginHost()
host.register(workspaceUiPlugin)
host.register(wikiDomainPlugin)
host.register(documentOrganizationPlugin)
const previewPlugin: Plugin = {
  id: '@lite-wiki/preview',
  version: '1.0.0',
  register() {}
}
host.register(previewPlugin)
host.register({
  id: '@lite-wiki/react-refresh-transform', version: '0.1.0', register() {
  },
})
await host.start()

const actions = host.contributions.get<WorkspaceUiActions>(workspaceUiActionsContributionKey)
assert.ok(actions)
assert.equal(host.state, 'active')

await host.stop()
assert.equal(host.contributions.get(workspaceUiActionsContributionKey), undefined)

console.log('Workspace UI 第一方插件、Wiki Domain 依赖和服务贡献测试通过。')
