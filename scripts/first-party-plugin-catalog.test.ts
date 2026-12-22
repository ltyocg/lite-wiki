import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { createPluginPackage } from '../tools/plugin-cli/src/plugin-package.ts'
import { discoverFirstPartyPlugins } from './lib/first-party-plugin-catalog.ts'

test('从 plugins 的直接子目录发现带插件标记的包，不求值入口', async () => {
  await using temporary = await fs.mkdtempDisposable(path.join(os.tmpdir(), 'lite-wiki-plugin-catalog-'))
  const projectRoot = temporary.path
  const plugins = path.join(projectRoot, 'plugins')
  const newPlugin = await createPluginPackage({ directory: path.join(plugins, 'z-new'), pluginId: '@example/new' })
  await fs.writeFile(
    path.join(newPlugin.sourceRoot, 'lifecycle.ts'),
    "throw new Error('发现时不得求值')\nexport default { activate() {} }\n"
  )
  await createPluginPackage({ directory: path.join(plugins, 'a-plugin'), pluginId: 'a-plugin' })
  await fs.mkdir(path.join(plugins, 'empty'))
  const ordinary = path.join(plugins, 'ordinary')
  await createPluginPackage({ directory: path.join(ordinary, 'nested'), pluginId: 'nested' })
  await fs.writeFile(path.join(ordinary, 'package.json'), JSON.stringify({ name: '@lite-wiki/ordinary' }))

  const catalog = discoverFirstPartyPlugins(projectRoot)
  expect(catalog.packages.map(({ manifest }) => manifest.id)).toStrictEqual(['a-plugin', '@example/new'])
  expect(catalog.resolve('z-new')).toBe(catalog.resolve('@example/new'))
  expect(catalog.resolve('z-new').manifest.activate).toBe('$:/plugins/@example/new/lifecycle.ts')
  expect(catalog.resolve('z-new').manifest.prepare).toBeUndefined()
  expect(() => catalog.resolve('ordinary')).toThrow('未知插件：ordinary')
})

test.each([
  { first: 'same-id', second: 'same-id', alias: 'same-id' },
  { first: 'second', second: '@example/another', alias: 'second' }
])('拒绝两个候选包共用选择名称 $alias', async ({ first, second, alias }) => {
  await using temporary = await fs.mkdtempDisposable(path.join(os.tmpdir(), 'lite-wiki-plugin-catalog-'))
  const plugins = path.join(temporary.path, 'plugins')
  await createPluginPackage({ directory: path.join(plugins, 'first'), pluginId: first })
  await createPluginPackage({ directory: path.join(plugins, 'second'), pluginId: second })

  expect(() => discoverFirstPartyPlugins(temporary.path)).toThrow(`插件名称冲突：${alias}`)
})
