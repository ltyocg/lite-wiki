import { createPluginResourcePath } from '@lite-wiki/core'
import { isPluginId, systemMainPath } from '@lite-wiki/core/build'
import assert from 'node:assert/strict'
import { classifyPackage } from '../packages/plugin-cli/src/build/dependencies.ts'
import { createPluginSourcePathMapper, toBootPath } from '../packages/plugin-cli/src/build/paths.ts'
import { createApplicationManifest } from './lib/application-manifest.ts'
import {
  availableFirstPartyPluginReferences,
  firstPartyPluginDefinitions,
  firstPartyPluginReferences,
} from './lib/first-party-plugin-catalog.ts'
import { resolveBuildPluginDefinitions } from './lib/plugin-build-definition.ts'
import { resolveFirstPartyPluginDefinitions } from './lib/plugin-selection.ts'

assert.equal(systemMainPath, '$:/core/main.js')
assert.equal(toBootPath('index.js'), '$:/boot/index.js')
assert.equal(
  createPluginResourcePath('@lite-wiki/workspace-ui', 'layout.js'),
  '$:/plugins/@lite-wiki/workspace-ui/layout.js',
)
assert.equal(isPluginId('@example/plugin-name'), true)
assert.equal(isPluginId('@publisher/plugin.name_2'), true)
assert.equal(isPluginId('@-publisher/-plugin_name.'), true)
assert.equal(isPluginId('@.publisher/plugin-'), true)
assert.equal(isPluginId('example.plugin-name'), true)
assert.equal(isPluginId('react'), true)
assert.equal(isPluginId('react-'), true)
assert.equal(isPluginId('@Publisher/plugin'), false)
assert.equal(isPluginId('-react'), false)
assert.equal(isPluginId('_react'), false)
assert.equal(isPluginId('.react'), false)
assert.equal(isPluginId('node_modules'), false)
assert.equal(isPluginId('favicon.ico'), false)
assert.equal(isPluginId('@publisher/plugin/name'), false)
assert.equal(isPluginId('@publisher/.plugin'), false)
assert.equal(isPluginId('@publisher/plugin$'), false)
assert.equal(isPluginId(`@example/${'a'.repeat(214)}`), false)
assert.equal(createPluginResourcePath('react', 'index.js'), '$:/plugins/react/index.js')
assert.throws(() => createPluginResourcePath('Workspace UI', 'layout.js'), /插件 ID 格式非法/)
assert.throws(() => createPluginResourcePath('@lite-wiki/workspace-ui', ''), /相对路径格式非法/)
assert.throws(() => createPluginResourcePath('@lite-wiki/workspace-ui', '../layout.js'), /相对路径格式非法/)
assert.equal(
  createPluginResourcePath('@lite-wiki/workspace-ui', 'assets/../layout.js'),
  '$:/plugins/@lite-wiki/workspace-ui/layout.js',
)
assert.equal(classifyPackage('@lite-wiki/core', process.cwd()), 'core')
assert.equal(classifyPackage('@lite-wiki/css-modules', process.cwd()), 'plugin')
assert.equal(classifyPackage('@lite-wiki/preview', process.cwd()), 'plugin')
assert.equal(classifyPackage('react', process.cwd()), 'external')

const availableBuildPluginDefinitions = resolveBuildPluginDefinitions(
  availableFirstPartyPluginReferences,
  process.cwd(),
)
for (const plugin of availableBuildPluginDefinitions) {
  assert.equal(isPluginId(plugin.id), true)
  const normalizedSourceDirectory = plugin.sourceDirectory.replace(/\\/g, '/')
  assert.notEqual(normalizedSourceDirectory, '')
  assert.equal(normalizedSourceDirectory === '..' || normalizedSourceDirectory.startsWith('../'), false)
  assert.equal(normalizedSourceDirectory.includes('/../'), false)
}
const previewBuildDefinition = availableBuildPluginDefinitions.find((plugin) => plugin.id === '@lite-wiki/preview')
assert.ok(previewBuildDefinition)
assert.equal(previewBuildDefinition.dependencies.react, '^19.3.0')
assert.equal('@lite-wiki/core' in previewBuildDefinition.dependencies, false)

const selectedWorkspacePlugins = resolveFirstPartyPluginDefinitions(['workspace-ui'])
assert.deepEqual(
  selectedWorkspacePlugins.map((plugin) => plugin.id),
  [
    '@lite-wiki/css-modules',
    '@lite-wiki/wiki-domain',
    '@lite-wiki/document-organization',
    '@lite-wiki/preview',
    '@lite-wiki/workspace-ui',
  ],
)

const applicationManifest = createApplicationManifest([], firstPartyPluginDefinitions)
assert.equal(applicationManifest.plugins.length, firstPartyPluginDefinitions.length)
for (const plugin of applicationManifest.plugins) {
  assert.equal(isPluginId(plugin.id), true)
  assert.equal(plugin.entry, createPluginResourcePath(plugin.id, 'index.js'))
  assert.equal('register' in plugin, false)
  assert.equal('sourceDirectory' in plugin, false)
}
assert.equal(applicationManifest.shell.entry, createPluginResourcePath('@lite-wiki/workspace-ui', 'layout.js'))

const localeManifest = createApplicationManifest(
  [{ path: '$:/plugins/@lite-wiki/preview/locales/zh-CN.json', text: '{}', type: 'application/json' }],
  firstPartyPluginDefinitions,
)
assert.deepEqual(localeManifest.locales, [
  {
    locale: 'zh-CN',
    namespace: '@lite-wiki/preview',
    path: '$:/plugins/@lite-wiki/preview/locales/zh-CN.json',
    pluginId: '@lite-wiki/preview',
  },
])

const unscopedPlugin = {
  ...firstPartyPluginDefinitions[0],
  assets: [],
  id: 'example-plugin',
  shell: false,
}
const unscopedLocaleManifest = createApplicationManifest(
  [{ path: '$:/plugins/example-plugin/locales/zh-CN.json', text: '{}', type: 'application/json' }],
  [...firstPartyPluginDefinitions, unscopedPlugin],
)
assert.deepEqual(unscopedLocaleManifest.locales, [
  {
    locale: 'zh-CN',
    namespace: 'example-plugin',
    path: '$:/plugins/example-plugin/locales/zh-CN.json',
    pluginId: 'example-plugin',
  },
])

const sourcePathMapper = createPluginSourcePathMapper(
  resolveBuildPluginDefinitions(firstPartyPluginReferences, process.cwd()),
  {
    entryMappings: [{ sourcePath: 'packages/core/src/main.ts', targetPath: systemMainPath }],
    systemMappings: [{ sourceDirectory: 'packages/core/src', outputDirectory: '' }],
  },
)
assert.equal(sourcePathMapper('plugins/preview/src/index.ts'), '$:/plugins/@lite-wiki/preview/index.js')
assert.equal(sourcePathMapper('packages/core/src/main.ts'), '$:/core/main.js')
assert.equal(sourcePathMapper('packages/core/src/platform/browser/index.ts'), '$:/core/platform/browser/index.js')

assert.throws(
  () => createApplicationManifest([], [firstPartyPluginDefinitions[0], { ...firstPartyPluginDefinitions[0] }]),
  /插件 ID 重复/,
)

console.log('插件市场 ID、资源入口地址和源码目录边界测试通过。')
