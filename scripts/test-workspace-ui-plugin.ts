import assert from 'node:assert/strict'
import { type LiteWikiPlugin, PluginHost } from '../src/kernel/index.ts'
import wikiDomainPlugin from '../src/plugins/wiki-domain/index.ts'
import workspaceUiPlugin, {
  type WorkspaceUiActions,
  workspaceUiActionsContributionId,
  workspaceUiActionsContributionType,
} from '../src/plugins/workspace-ui/index.ts'

const host = new PluginHost({})
host.register(workspaceUiPlugin)
host.register(wikiDomainPlugin)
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
