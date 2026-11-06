import { createPluginResourcePath, isPluginId } from '@lite-wiki/core'
import { systemMainPath } from '@lite-wiki/runtime'
import { expect, test } from 'vitest'
import { classifyPackage } from '../packages/plugin-cli/src/build/dependencies.ts'
import { createPluginSourcePathMapper, toBootPath } from '../packages/plugin-cli/src/build/paths.ts'
import { firstPartyPluginDefinitions, firstPartyPluginReferences } from './lib/first-party-plugin-catalog.ts'
import { resolveBuildPluginDefinitions } from './lib/plugin-build-definition.ts'

test('插件 ID、资源入口地址、运行时插件定义和源码目录边界', () => {
  expect(systemMainPath).toBe('$:/core/main.js')
  expect(toBootPath('index.js')).toBe('$:/boot/index.js')
  expect(createPluginResourcePath('@lite-wiki/workspace-ui', 'layout.js')).toBe(
    '$:/plugins/@lite-wiki/workspace-ui/layout.js'
  )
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
  expect(() => createPluginResourcePath('Workspace UI', 'layout.js')).toThrow(/Invalid plugin ID format/)
  expect(() => createPluginResourcePath('@lite-wiki/workspace-ui', '')).toThrow(/Invalid plugin resource relative path/)
  expect(() => createPluginResourcePath('@lite-wiki/workspace-ui', '../layout.js')).toThrow(
    /Invalid plugin resource relative path/
  )
  expect(createPluginResourcePath('@lite-wiki/workspace-ui', 'assets/../layout.js')).toBe(
    '$:/plugins/@lite-wiki/workspace-ui/layout.js'
  )
  expect(classifyPackage('@lite-wiki/core', process.cwd())).toBe('core')
  expect(classifyPackage('@lite-wiki/css-modules', process.cwd())).toBe('plugin')
  expect(classifyPackage('@lite-wiki/mdx', process.cwd())).toBe('plugin')
  expect(classifyPackage('@lite-wiki/react', process.cwd())).toBe('plugin')
  expect(classifyPackage('react', process.cwd())).toBe('external')

  expect(firstPartyPluginDefinitions.length).toBe(firstPartyPluginReferences.length)
  for (const plugin of firstPartyPluginDefinitions) {
    expect(isPluginId(plugin.id)).toBe(true)
  }
  expect(
    firstPartyPluginDefinitions.every((plugin) => plugin.version === '0.1.0'),
    '版本从 package.json 生成'
  ).toBe(true)
  expect(firstPartyPluginDefinitions.find((plugin) => plugin.id === '@lite-wiki/mdx')?.contentTypes).toStrictEqual([
    { contentType: 'text/markdown', module: '$:/plugins/@lite-wiki/mdx/mdx-handler.ts' },
    { contentType: 'text/mdx', module: '$:/plugins/@lite-wiki/mdx/mdx-handler.ts' }
  ])

  const sourcePathMapper = createPluginSourcePathMapper(
    resolveBuildPluginDefinitions(firstPartyPluginReferences, process.cwd()),
    {
      entryMappings: [
        { sourcePath: 'packages/core/src/application/main.ts', targetPath: systemMainPath },
        { sourcePath: 'packages/core/src/preview/worker.ts', targetPath: '$:/core/preview-worker.js' }
      ],
      systemMappings: [{ sourceDirectory: 'packages/core/src', outputDirectory: '' }]
    }
  )
  expect(sourcePathMapper('plugins/workspace-ui/src/index.ts')).toBe('$:/plugins/@lite-wiki/workspace-ui/index.js')
  expect(sourcePathMapper('plugins/react/src/jsx-handler.ts')).toBe('$:/plugins/@lite-wiki/react/jsx-handler.js')
  expect(sourcePathMapper('plugins/css-modules/src/css-handler.ts')).toBe(
    '$:/plugins/@lite-wiki/css-modules/css-handler.js'
  )
  expect(sourcePathMapper('plugins/mdx/src/mdx-handler.ts')).toBe('$:/plugins/@lite-wiki/mdx/mdx-handler.js')
  expect(sourcePathMapper('packages/core/src/application/main.ts')).toBe('$:/core/main.js')
  expect(sourcePathMapper('packages/core/src/application/contracts.ts')).toBe('$:/core/application/contracts.js')
  expect(sourcePathMapper('packages/core/src/preview/worker.ts'), '固定入口的契约 id 由 entryMapping 保持').toBe(
    '$:/core/preview-worker.js'
  )

  const rawSourcePathMapper = createPluginSourcePathMapper(
    resolveBuildPluginDefinitions(firstPartyPluginReferences, process.cwd()),
    {
      preserveExtensionsForPluginIds: new Set(['@lite-wiki/workspace-ui']),
      entryMappings: [{ sourcePath: 'packages/core/src/application/main.ts', targetPath: systemMainPath }],
      systemMappings: [{ sourceDirectory: 'packages/core/src', outputDirectory: '' }]
    }
  )
  expect(rawSourcePathMapper('plugins/workspace-ui/src/index.ts')).toBe('$:/plugins/@lite-wiki/workspace-ui/index.ts')
  expect(rawSourcePathMapper('packages/core/src/preview/worker.ts'), '无 entryMapping 时保留子目录路径').toBe(
    '$:/core/preview/worker.js'
  )
  expect(rawSourcePathMapper('packages/core/src/application/contracts.ts')).toBe('$:/core/application/contracts.js')
})
