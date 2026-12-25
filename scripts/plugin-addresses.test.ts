import { createPluginResourcePath, isPluginId } from '@lite-wiki/core'
import { systemMainPath } from '@lite-wiki/runtime'
import { expect, test } from 'vitest'
import { classifyPackage } from '../tools/plugin-cli/src/build/dependencies.ts'
import { createPluginSourcePathMapper, toBootPath } from '../tools/plugin-cli/src/build/paths.ts'
import { resolveFirstPartyPlugin } from './lib/first-party-plugin-catalog.ts'
import { resolveBuildPluginDefinitions } from './lib/plugin-build-definition.ts'
import { resolveFirstPartyPlugins } from './lib/plugin-selection.ts'

test('插件 ID、资源入口地址、运行时插件定义和源码目录边界', () => {
  expect(systemMainPath).toBe('$:/core/main.js')
  expect(toBootPath('index.js')).toBe('$:/boot/index.js')
  expect(createPluginResourcePath('@lite-wiki/wiki-ui', 'layout.js')).toBe('$:/plugins/@lite-wiki/wiki-ui/layout.js')
  expect(isPluginId('@example/plugin-name')).toBe(true)
  expect(isPluginId('@publisher/plugin.name_2')).toBe(true)
  expect(isPluginId('@-publisher/-plugin_name.')).toBe(true)
  expect(isPluginId('@.publisher/plugin-')).toBe(true)
  expect(isPluginId('example.plugin-name')).toBe(true)
  expect(isPluginId('react')).toBe(true)
  expect(isPluginId('react-')).toBe(true)
  expect(isPluginId('@Publisher/plugin')).toBe(false)
  expect(isPluginId('-react')).toBe(false)
  expect(isPluginId('_react')).toBe(false)
  expect(isPluginId('.react')).toBe(false)
  expect(isPluginId('node_modules')).toBe(false)
  expect(isPluginId('favicon.ico')).toBe(false)
  expect(isPluginId('@publisher/plugin/name')).toBe(false)
  expect(isPluginId('@publisher/.plugin')).toBe(false)
  expect(isPluginId('@publisher/plugin$')).toBe(false)
  expect(isPluginId(`@example/${'a'.repeat(214)}`)).toBe(false)
  expect(createPluginResourcePath('react', 'index.js')).toBe('$:/plugins/react/index.js')
  expect(() => createPluginResourcePath('Wiki UI', 'layout.js')).toThrow(/Invalid plugin ID format/)
  expect(() => createPluginResourcePath('@lite-wiki/wiki-ui', '')).toThrow(/Invalid plugin resource relative path/)
  expect(() => createPluginResourcePath('@lite-wiki/wiki-ui', '../layout.js')).toThrow(
    /Invalid plugin resource relative path/
  )
  expect(createPluginResourcePath('@lite-wiki/wiki-ui', 'assets/../layout.js')).toBe(
    '$:/plugins/@lite-wiki/wiki-ui/layout.js'
  )
  expect(classifyPackage('@lite-wiki/core', process.cwd())).toBe('core')
  expect(classifyPackage('@lite-wiki/css-modules', process.cwd())).toBe('plugin')
  expect(classifyPackage('@lite-wiki/mdx', process.cwd())).toBe('plugin')
  expect(classifyPackage('@lite-wiki/react', process.cwd())).toBe('plugin')
  expect(classifyPackage('react', process.cwd())).toBe('external')

  const firstPartyPlugins = resolveFirstPartyPlugins()
  const firstPartyPluginDefinitions = firstPartyPlugins.map(({ manifest }) => manifest)
  for (const plugin of firstPartyPluginDefinitions) {
    expect(isPluginId(plugin.id)).toBe(true)
  }
  expect(
    firstPartyPluginDefinitions.every((plugin) => plugin.version === '0.1.0'),
    '版本从 package.json 生成'
  ).toBe(true)
  expect(firstPartyPluginDefinitions.find((plugin) => plugin.id === '@lite-wiki/mdx')?.contentModules).toBe(
    '$:/plugins/@lite-wiki/mdx/content-modules.ts'
  )
  expect(
    firstPartyPluginDefinitions.find((plugin) => plugin.id === '@lite-wiki/wiki-ui')?.pluginDependencies
  ).toStrictEqual([
    '@lite-wiki/content-compiler',
    '@lite-wiki/css-modules',
    '@lite-wiki/mdx',
    '@lite-wiki/react',
    '@lite-wiki/wiki-domain'
  ])
  expect(
    firstPartyPluginDefinitions.find(({ id }) => id === '@lite-wiki/content-compiler')?.optionalPluginDependencies
  ).toEqual(['@lite-wiki/worker-executor'])
  expect(firstPartyPluginDefinitions.map(({ id }) => id)).not.toContain('@lite-wiki/worker-executor')
  expect(resolveFirstPartyPlugins(['wiki-ui']).map(({ manifest }) => manifest.id)).not.toContain(
    '@lite-wiki/worker-executor'
  )
  expect(resolveFirstPartyPlugins(['wiki-ui', 'worker-executor']).map(({ manifest }) => manifest.id)).toContain(
    '@lite-wiki/worker-executor'
  )
  expect(firstPartyPluginDefinitions.find((plugin) => plugin.id === '@lite-wiki/wiki-ui')?.ui).toBe(
    '$:/plugins/@lite-wiki/wiki-ui/ui/index.tsx'
  )
  expect(resolveFirstPartyPlugins(['tiddlywiki-ui']).map(({ manifest }) => manifest.id)).toStrictEqual([
    '@lite-wiki/wiki-domain',
    '@lite-wiki/tiddlywiki-ui'
  ])

  const sourcePathMapper = createPluginSourcePathMapper(
    resolveBuildPluginDefinitions([...firstPartyPlugins, resolveFirstPartyPlugin('worker-executor')], process.cwd()),
    {
      systemMappings: [{ sourceDirectory: 'packages/core/src', outputDirectory: '' }]
    }
  )
  expect(sourcePathMapper('plugins/css-modules/src/lifecycle.ts')).toBe(
    '$:/plugins/@lite-wiki/css-modules/lifecycle.js'
  )
  expect(sourcePathMapper('plugins/wiki-ui/src/ui/index.tsx')).toBe('$:/plugins/@lite-wiki/wiki-ui/ui/index.js')
  expect(sourcePathMapper('plugins/react/src/content-modules.ts')).toBe(
    '$:/plugins/@lite-wiki/react/content-modules.js'
  )
  expect(sourcePathMapper('plugins/css-modules/src/content-modules.ts')).toBe(
    '$:/plugins/@lite-wiki/css-modules/content-modules.js'
  )
  expect(sourcePathMapper('plugins/mdx/src/content-modules.ts')).toBe('$:/plugins/@lite-wiki/mdx/content-modules.js')
  expect(sourcePathMapper('packages/core/src/main.ts'), '契约 ResourceId 与源码位置一致').toBe(systemMainPath)
  expect(sourcePathMapper('packages/core/src/application/contracts.ts')).toBe('$:/core/application/contracts.js')
  expect(sourcePathMapper('plugins/worker-executor/src/worker.ts')).toBe(
    '$:/plugins/@lite-wiki/worker-executor/worker.js'
  )

  const rawSourcePathMapper = createPluginSourcePathMapper(
    resolveBuildPluginDefinitions(firstPartyPlugins, process.cwd()),
    {
      preserveExtensionsForPluginIds: new Set(['@lite-wiki/wiki-ui']),
      systemMappings: [{ sourceDirectory: 'packages/core/src', outputDirectory: '' }]
    }
  )
  expect(rawSourcePathMapper('plugins/wiki-ui/src/ui/index.tsx'), '源码模式保留插件源文件扩展名').toBe(
    '$:/plugins/@lite-wiki/wiki-ui/ui/index.tsx'
  )
})
