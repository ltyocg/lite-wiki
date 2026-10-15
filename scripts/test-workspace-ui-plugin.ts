import assert from 'node:assert/strict'
import { type LiteWikiPlugin, PluginHost } from '../src/kernel/index.ts'
import { createWikiDomainPlugin } from '../src/plugins/wiki-domain/index.ts'
import {
  createWorkspaceUiPlugin,
  type WorkspaceUiActions,
  workspaceUiActionsContributionId,
  workspaceUiActionsContributionType,
} from '../src/plugins/workspace-ui/index.ts'

const host = new PluginHost({ kernelVersion: '1.0.0' })
host.register(createWorkspaceUiPlugin())
host.register(createWikiDomainPlugin())
const previewPlugin: LiteWikiPlugin = {
  id: 'lite-wiki.preview',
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
