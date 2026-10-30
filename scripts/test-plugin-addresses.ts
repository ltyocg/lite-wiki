import { createPluginResourcePath, isPluginId } from '@lite-wiki/core'
import { systemMainPath } from '@lite-wiki/runtime'
import assert from 'node:assert/strict'
import { classifyPackage } from '../packages/plugin-cli/src/build/dependencies.ts'
import { createPluginSourcePathMapper, toBootPath } from '../packages/plugin-cli/src/build/paths.ts'
import { firstPartyPluginDefinitions, firstPartyPluginReferences } from './lib/first-party-plugin-catalog.ts'
import { resolveBuildPluginDefinitions } from './lib/plugin-build-definition.ts'

assert.equal(systemMainPath, '$:/core/main.js')
assert.equal(toBootPath('index.js'), '$:/boot/index.js')
assert.equal(
  createPluginResourcePath('@lite-wiki/workspace-ui', 'layout.js'),
  '$:/plugins/@lite-wiki/workspace-ui/layout.js'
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
assert.throws(() => createPluginResourcePath('Workspace UI', 'layout.js'), /Invalid plugin ID format/)
assert.throws(() => createPluginResourcePath('@lite-wiki/workspace-ui', ''), /Invalid plugin resource relative path/)
assert.throws(
  () => createPluginResourcePath('@lite-wiki/workspace-ui', '../layout.js'),
  /Invalid plugin resource relative path/
)
assert.equal(
  createPluginResourcePath('@lite-wiki/workspace-ui', 'assets/../layout.js'),
  '$:/plugins/@lite-wiki/workspace-ui/layout.js'
)
assert.equal(classifyPackage('@lite-wiki/core', process.cwd()), 'core')
assert.equal(classifyPackage('@lite-wiki/css-modules', process.cwd()), 'plugin')
assert.equal(classifyPackage('@lite-wiki/preview', process.cwd()), 'plugin')
assert.equal(classifyPackage('@lite-wiki/react-refresh-transform', process.cwd()), 'plugin')
assert.equal(classifyPackage('react', process.cwd()), 'external')

assert.equal(firstPartyPluginDefinitions.length, firstPartyPluginReferences.length)
for (const plugin of firstPartyPluginDefinitions) {
  assert.equal(isPluginId(plugin.id), true)
  for (const asset of plugin.assets ?? []) {
    assert.equal(asset.path.startsWith(`$:/plugins/${plugin.id}/`), true)
  }
}
assert.equal(
  firstPartyPluginDefinitions.every((plugin) => plugin.version === '0.1.0'),
  true,
  '版本从 package.json 生成',
)

const sourcePathMapper = createPluginSourcePathMapper(
  resolveBuildPluginDefinitions(firstPartyPluginReferences, process.cwd()),
  {
    entryMappings: [{ sourcePath: 'packages/core/src/main.ts', targetPath: systemMainPath }],
    systemMappings: [{ sourceDirectory: 'packages/core/src', outputDirectory: '' }]
  }
)
assert.equal(sourcePathMapper('plugins/preview/src/index.ts'), '$:/plugins/@lite-wiki/preview/index.js')
assert.equal(
  sourcePathMapper('plugins/react-refresh-transform/src/transform.ts'),
  '$:/plugins/@lite-wiki/react-refresh-transform/transform.js',
)
assert.equal(sourcePathMapper('packages/core/src/main.ts'), '$:/core/main.js')
assert.equal(sourcePathMapper('packages/core/src/application.ts'), '$:/core/application.js')

const rawSourcePathMapper = createPluginSourcePathMapper(
  resolveBuildPluginDefinitions(firstPartyPluginReferences, process.cwd()),
  {
    preserveExtensionsForPluginIds: new Set(['@lite-wiki/preview']),
    entryMappings: [{ sourcePath: 'packages/core/src/main.ts', targetPath: systemMainPath }],
    systemMappings: [{ sourceDirectory: 'packages/core/src', outputDirectory: '' }]
  }
)
assert.equal(rawSourcePathMapper('plugins/preview/src/index.ts'), '$:/plugins/@lite-wiki/preview/index.ts')
assert.equal(
  rawSourcePathMapper('plugins/preview/src/preview-worker.ts'),
  '$:/plugins/@lite-wiki/preview/preview-worker.ts'
)
assert.equal(rawSourcePathMapper('packages/core/src/application.ts'), '$:/core/application.js')

console.log('插件 ID、资源入口地址、运行时插件定义和源码目录边界测试通过。')
