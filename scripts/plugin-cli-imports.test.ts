// @vitest-environment jsdom

import { isPluginResourceBundle, ResourceStore } from '@lite-wiki/core'
import {
  createRecordCatalogFrom,
  getRuntimeApi,
  iterateRuntimeModuleRequests,
  precompiledModuleMimeType,
  RuntimeModuleLoader
} from '@lite-wiki/runtime'
import '../packages/core/src/platform/compiler.ts'
import fs from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { buildPluginPackage } from '../tools/plugin-cli/src/plugin-build.ts'
import { createPluginPackage } from '../tools/plugin-cli/src/plugin-package.ts'

test('插件无需声明扩展即可导入 JS、CSS、JSON 和 TXT', async () => {
  const fixtureRoot = path.resolve('dist')
  await fs.mkdir(fixtureRoot, { recursive: true })
  const packageDirectory = await fs.mkdtemp(path.join(fixtureRoot, 'default-imports-'))
  try {
    const alias = '@acme/default-imports'
    const pkg = await createPluginPackage({ directory: packageDirectory, pluginId: alias })
    expect(pkg.manifest).not.toHaveProperty('contentModules')
    await fs.writeFile(pkg.packageJsonPath, JSON.stringify({ ...pkg.packageJson, exports: { '.': './src/index.ts' } }))

    const note = '  纯文本\n<example>\n'
    const files = {
      'index.ts': [
        "import value from './value.js'",
        "import sheet from './theme.css' with { type: 'css' }",
        "import rawModuleSheet from './panel.module.css' with { type: 'css' }",
        "import data from './data.json' with { type: 'json' }",
        "import note from './note.txt' with { type: 'text' }",
        "export const readNote = () => import('./later.txt', { with: { type: 'text' } }).then((module) => module.default)",
        'export default { value, sheet, rawModuleSheet, data, note }'
      ].join('\n'),
      'value.js': 'export default 42',
      'theme.css': 'body { color: red; }',
      'panel.module.css': '.panel { color: blue; }',
      'data.json': '{"enabled":true}',
      'note.txt': note,
      'later.txt': '延迟读取'
    }
    await Promise.all(
      Object.entries(files).map(([name, content]) => fs.writeFile(path.join(packageDirectory, 'src', name), content))
    )

    for (const source of [false, true]) {
      const build = await buildPluginPackage({
        outputDirectory: path.join(packageDirectory, source ? 'source' : 'compiled'),
        packageDirectory,
        source
      })
      const store = ResourceStore.fromSnapshot(JSON.parse(await fs.readFile(build.resourceBundleFile, 'utf8')))
      const bundle = store.getBundle(`$:/plugins/${alias}`)
      if (!bundle || !isPluginResourceBundle(bundle)) throw new Error('Fixture Plugin Bundle is missing.')
      expect(bundle.manifest).not.toHaveProperty('activate')
      const entry = bundle.moduleAliases![alias]
      if (!source) {
        const record = store.getResource(entry)!
        expect(record.content.mimeType).toBe(precompiledModuleMimeType)
        const requests = [...iterateRuntimeModuleRequests(record)]
        for (const file of ['note.txt', 'later.txt']) {
          expect(requests).toContainEqual({
            specifier: `$:/plugins/@acme/default-imports/${file}`,
            attributes: { type: 'text' }
          })
        }
      }
      const loader = new RuntimeModuleLoader(createRecordCatalogFrom(store.listResources(), store.listBundles()), {
        runtimeCompiler: source
          ? getRuntimeApi().readRuntimeCompiler()
          : {
              transform() {
                throw new Error('预编译插件不应再次转译')
              }
            }
      })
      try {
        const module = await loader.import(entry)
        expect(module.default).toEqual({
          value: 42,
          sheet: expect.any(CSSStyleSheet),
          rawModuleSheet: expect.any(CSSStyleSheet),
          data: { enabled: true },
          note
        })
        const { sheet, rawModuleSheet } = module.default as { sheet: CSSStyleSheet; rawModuleSheet: CSSStyleSheet }
        expect(sheet.cssRules[0]?.cssText).toMatch(/red/)
        expect(rawModuleSheet.cssRules[0]?.cssText).toMatch(/\.panel.*blue/)
        await expect((module.readNote as () => Promise<string>)()).resolves.toBe('延迟读取')
      } finally {
        await loader.close()
      }
    }
  } finally {
    expect(path.dirname(path.resolve(packageDirectory))).toBe(fixtureRoot)
    await fs.rm(packageDirectory, { recursive: true, force: true })
  }
}, 180_000)
