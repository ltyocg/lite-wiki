import assert from 'node:assert/strict'
import {type LiteWikiPlugin, PluginHost} from '../src/kernel/index.ts'
import {createWikiDomainPlugin} from '../src/plugins/wiki-domain/index.ts'
import {createWorkspaceUiPlugin, type WorkspaceUiCommands, workspaceUiCommandsContributionId, workspaceUiCommandsContributionType} from '../src/plugins/workspace-ui/index.ts'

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

const commands = host.contributions.get<WorkspaceUiCommands>(
  workspaceUiCommandsContributionType,
  workspaceUiCommandsContributionId,
)
assert.ok(commands)
assert.equal(host.state, 'active')

await host.stop()
assert.equal(host.contributions.get(workspaceUiCommandsContributionType, workspaceUiCommandsContributionId), undefined)

console.log('Workspace UI 第一方插件、Wiki Domain 依赖和服务贡献测试通过。')
