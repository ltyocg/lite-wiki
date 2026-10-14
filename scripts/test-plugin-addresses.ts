import assert from 'node:assert/strict'
import { createPluginResourcePath, systemMainPath } from '../src/kernel/index.ts'
import {
  availableFirstPartyPluginDefinitions,
  firstPartyPluginDefinitions,
} from '../src/plugins/application-manifests.ts'
import { createApplicationManifest } from './lib/application-manifest.ts'
import { resolveFirstPartyPluginDefinitions } from './lib/plugin-selection.ts'

assert.equal(systemMainPath, 'lw://system/main.js')
assert.equal(createPluginResourcePath('workspace-ui', 'layout.js'), 'lw://system/plugins/workspace-ui/layout.js')
assert.throws(() => createPluginResourcePath('Workspace UI', 'layout.js'), /命名空间格式非法/)
assert.throws(() => createPluginResourcePath('workspace-ui', ''), /相对路径格式非法/)
assert.throws(() => createPluginResourcePath('workspace-ui', '../layout.js'), /相对路径格式非法/)
assert.throws(() => createPluginResourcePath('workspace-ui', 'assets/../layout.js'), /相对路径格式非法/)

for (const plugin of availableFirstPartyPluginDefinitions) {
  assert.match(plugin.resourceNamespace, /^[a-z][a-z0-9-]*$/)
  const normalizedSourceDirectory = plugin.sourceDirectory.replace(/\\/g, '/')
  assert.notEqual(normalizedSourceDirectory, '')
  assert.equal(normalizedSourceDirectory === '..' || normalizedSourceDirectory.startsWith('../'), false)
  assert.equal(normalizedSourceDirectory.includes('/../'), false)
  assert.equal(plugin.entry.startsWith(`lw://system/plugins/${plugin.resourceNamespace}/`), true, plugin.id)
  if (plugin.shell) {
    assert.equal(plugin.shell.entry.startsWith(`lw://system/plugins/${plugin.resourceNamespace}/`), true, plugin.id)
  }
}

const selectedWorkspacePlugins = resolveFirstPartyPluginDefinitions(['workspace-ui'])
assert.deepEqual(
  selectedWorkspacePlugins.map((plugin) => plugin.id),
  ['lite-wiki.wiki-domain', 'lite-wiki.preview', 'lite-wiki.workspace-ui'],
)

const applicationManifest = createApplicationManifest([], firstPartyPluginDefinitions)
assert.equal(applicationManifest.plugins.length, firstPartyPluginDefinitions.length)
for (const plugin of applicationManifest.plugins) {
  assert.equal(typeof plugin.resourceNamespace, 'string')
  assert.equal('sourceDirectory' in plugin, false)
}

console.log('插件身份、资源命名空间和源码目录边界测试通过。')
