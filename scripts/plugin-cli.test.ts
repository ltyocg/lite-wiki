import { ResourceStore } from '@lite-wiki/core'
import { createRecordCatalogFrom, runtimeApi, RuntimeModuleLoader } from '@lite-wiki/runtime'
import { JSDOM } from 'jsdom'
import '../packages/core/src/platform/compiler.ts'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, vi } from 'vitest'
import { buildSourceModuleResources } from '../packages/plugin-cli/src/build/resources.ts'
import { buildPluginPackage } from '../packages/plugin-cli/src/plugin-build.ts'
import {
  createPluginPackage,
  getPluginName,
  inspectPluginPackage,
  loadPluginPackageSync
} from '../packages/plugin-cli/src/plugin-package.ts'
import { resolveBuildPluginDefinitions } from './lib/plugin-build-definition.ts'

test('插件脚手架、源码模式构建、exports 别名与 HTML 声明检查', async () => {
  const projectRoot = process.cwd()
  const packageDirectory = path.join(projectRoot, 'plugins', '.plugin-cli-fixture')
  const outputDirectory = path.join(projectRoot, 'dist', '.plugin-cli-fixture')
  const sourceOutputDirectory = path.join(projectRoot, 'dist', '.plugin-cli-fixture-source')

  expect(getPluginName('react')).toBe('react')
  expect(getPluginName('@acme/react')).toBe('react')

  expect(path.resolve(packageDirectory)).toBe(path.join(path.resolve(projectRoot), 'plugins', '.plugin-cli-fixture'))
  await fs.rm(packageDirectory, { recursive: true, force: true })
  await fs.rm(outputDirectory, { recursive: true, force: true })
  await fs.rm(sourceOutputDirectory, { recursive: true, force: true })

  try {
    const created = await createPluginPackage({
      directory: packageDirectory,
      pluginId: '@acme/plugin-cli-fixture',
      shell: true
    })
    expect(created.manifest.id).toBe('@acme/plugin-cli-fixture')
    expect(created.sourceDirectory).toBe('plugins/.plugin-cli-fixture/src')
    const jsxSource = 'export const fixtureElement = <span>source</span>\n'
    await fs.writeFile(path.join(packageDirectory, 'src', 'fixture.jsx'), jsxSource, 'utf8')
    const packageJson = JSON.parse(await fs.readFile(path.join(packageDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
      liteWiki?: { kind?: unknown; html?: string; importResolvers?: unknown; contentTypes?: unknown }
      exports?: Record<string, string>
      scripts?: Record<string, string>
    }
    expect(packageJson.liteWiki?.kind).toBe('plugin')
    expect(packageJson.devDependencies?.['@lite-wiki/plugin-cli']).toBe('^0.1.0')
    expect(packageJson.scripts?.check).toBe('lite-wiki-plugin check .')
    expect(packageJson.scripts?.build).toBe('lite-wiki-plugin build .')
    packageJson.dependencies = {
      ...packageJson.dependencies,
      '@lite-wiki/react': 'workspace:*',
      react: '^19.3.1'
    }
    packageJson.exports = {
      ...packageJson.exports,
      './jsx': './src/jsx-reexport.ts',
      './fixture': './src/fixture.jsx',
      './consumer': './src/alias-consumer.ts',
      './provider': './src/nested/preview-provider.ts'
    }
    packageJson.liteWiki!.importResolvers = ['documents']
    packageJson.liteWiki!.contentTypes = [{ contentType: 'text/x-fixture', module: './src/fixture-handler.ts' }]
    await fs.mkdir(path.join(packageDirectory, 'src', 'nested'), { recursive: true })
    await fs.writeFile(
      path.join(packageDirectory, 'src', 'nested', 'preview-provider.ts'),
      'export const answer = 42\n',
      'utf8'
    )
    await fs.writeFile(
      path.join(packageDirectory, 'src', 'alias-consumer.ts'),
      'export async function load(request: string) { return (await import(request)).answer }\n',
      'utf8'
    )
    await fs.writeFile(
      path.join(packageDirectory, 'src', 'fixture-handler.ts'),
      "export async function compile(source: string): Promise<string> {\n  return 'export default ' + JSON.stringify(source)\n}\n",
      'utf8'
    )
    await fs.writeFile(path.join(packageDirectory, 'package.json'), JSON.stringify(packageJson, null, 2), 'utf8')
    const installedReact = path.dirname(
      createRequire(new URL('../plugins/wiki-shell/package.json', import.meta.url)).resolve('react/package.json')
    )
    await fs.mkdir(path.join(packageDirectory, 'node_modules'), { recursive: true })
    await fs.symlink(installedReact, path.join(packageDirectory, 'node_modules', 'react'), 'junction')
    await fs.writeFile(
      path.join(packageDirectory, 'src', 'jsx-reexport.ts'),
      `
    export { createReactModuleSupply } from '@lite-wiki/react/module-supply'
  `,
      'utf8'
    )

    const inspection = await inspectPluginPackage(packageDirectory)
    expect(inspection.errors).toStrictEqual([])
    expect(inspection.warnings).toStrictEqual([])

    const build = await buildPluginPackage({
      outputDirectory,
      packageDirectory
    })
    expect(build.pluginId).toBe('@acme/plugin-cli-fixture')
    expect(build.fileCount >= 2).toBeTruthy()

    const manifest = JSON.parse(await fs.readFile(build.manifestFile, 'utf8')) as {
      entry: string
      files: readonly { path: string }[]
      resourceBundles: string
      contentTypes?: readonly { contentType: string; module: string }[]
    }
    expect(manifest.entry).toBe('$:/plugins/@acme/plugin-cli-fixture/index.js')
    expect(manifest.resourceBundles).toBe('resource-bundles.json')
    expect(manifest.files.some(({ path: resourcePath }) => resourcePath.endsWith('/index.js'))).toBeTruthy()
    expect(manifest.contentTypes, 'contentTypes 声明进入构建 manifest，module 编译为 .js').toStrictEqual([
      { contentType: 'text/x-fixture', module: '$:/plugins/@acme/plugin-cli-fixture/fixture-handler.js' }
    ])
    expect(
      manifest.files.some(({ path: resourcePath }) => resourcePath.endsWith('/fixture-handler.js')),
      'handler 构建为自包含单文件产物'
    ).toBeTruthy()
    await fs.access(
      path.join(outputDirectory, 'system', 'plugins', '@acme', 'plugin-cli-fixture', 'fixture-handler.js')
    )
    await fs.access(path.join(outputDirectory, 'system', 'plugins', '@acme', 'plugin-cli-fixture', 'layout.js'))
    const jsxArtifact = await fs.readFile(
      path.join(outputDirectory, 'system', 'plugins', '@acme', 'plugin-cli-fixture', 'jsx-reexport.js'),
      'utf8'
    )
    expect(
      jsxArtifact.includes('$:/plugins/@lite-wiki/react/module-supply.js'),
      '独立构建保留依赖插件 API 的资源身份'
    ).toBe(true)
    const resourceBundles = JSON.parse(await fs.readFile(build.resourceBundleFile, 'utf8')) as readonly {
      id: string
      bundleType: string
      title?: string
      manifest?: {
        version?: string
        importResolvers?: readonly string[]
        contentTypes?: readonly { contentType: string; module: string }[]
      }
      entries: readonly { id: string }[]
    }[]
    expect(resourceBundles.filter((bundle) => bundle.bundleType === 'plugin').length).toBe(1)
    expect(
      resourceBundles.some((bundle) => bundle.bundleType === 'dependency' && bundle.title === 'react'),
      'JSX 运行时以依赖 Bundle 交付'
    ).toBe(true)
    expect(resourceBundles[0]?.id).toBe('$:/plugins/@acme/plugin-cli-fixture')
    expect(resourceBundles[0]?.bundleType).toBe('plugin')
    expect(resourceBundles[0]?.title).toBe('@acme/plugin-cli-fixture')
    expect(resourceBundles[0]?.manifest?.version).toBe('0.1.0')
    expect(
      resourceBundles[0]?.manifest?.importResolvers,
      'importResolvers 声明随 manifest 进入插件 Bundle'
    ).toStrictEqual(['documents'])
    expect(resourceBundles[0]?.manifest?.contentTypes, 'contentTypes 声明随 manifest 进入插件 Bundle').toStrictEqual([
      { contentType: 'text/x-fixture', module: '$:/plugins/@acme/plugin-cli-fixture/fixture-handler.js' }
    ])
    expect(resourceBundles[0]?.entries.some(({ id }) => id.endsWith('/index.js'))).toBeTruthy()

    const sourceBuild = await buildPluginPackage({
      outputDirectory: sourceOutputDirectory,
      packageDirectory,
      source: true
    })
    const sourceManifest = JSON.parse(await fs.readFile(sourceBuild.manifestFile, 'utf8')) as {
      entry: string
      files: readonly { path: string }[]
    }
    expect(sourceManifest.entry).toBe('$:/plugins/@acme/plugin-cli-fixture/index.ts')
    expect(sourceManifest.files.some(({ path: resourcePath }) => resourcePath.endsWith('/layout.ts'))).toBeTruthy()
    const sourceBundleSnapshot = JSON.parse(await fs.readFile(sourceBuild.resourceBundleFile, 'utf8')) as readonly {
      id: string
      entries: readonly {
        id: string
        content: { data: string; mimeType: string }
        fields: Readonly<Record<string, unknown>>
      }[]
    }[]
    const sourceBundle = sourceBundleSnapshot.find(({ id }) => id === '$:/plugins/@acme/plugin-cli-fixture')
    expect(sourceBundle).toBeTruthy()
    const sourceLayout = sourceBundle!.entries.find(({ id }) => id.endsWith('/layout.ts'))
    expect(sourceLayout?.content.mimeType).toBe('text/typescript')
    const layoutSource = await fs.readFile(path.join(packageDirectory, 'src', 'layout.ts'), 'utf8')
    expect(sourceLayout?.content.data).toBe(layoutSource)
    const sourceJsx = sourceBundle!.entries.find(({ id }) => id.endsWith('/fixture.jsx'))
    expect(sourceJsx?.content.mimeType).toBe('text/jsx')
    expect(sourceJsx?.content.data).toBe(jsxSource)
    expect(sourceJsx?.fields.sourceLanguage).toBe('jsx')

    const alias = '@acme/plugin-cli-fixture/provider'
    const providerId = '$:/plugins/@acme/plugin-cli-fixture/nested/preview-provider.ts'
    const sourceStore = ResourceStore.fromSnapshot(sourceBundleSnapshot)
    const storeCatalog = createRecordCatalogFrom(sourceStore.listResources(), sourceStore.listBundles())
    expect(storeCatalog.resolve(alias)?.id, 'exports 别名不必与源码路径同名').toBe(providerId)
    expect(storeCatalog.resolve('@acme/plugin-cli-fixture/nested/preview-provider'), '内部路径不自动公开').toBe(null)
    const sourceLoader = new RuntimeModuleLoader(storeCatalog, {
      runtimeCompiler: runtimeApi.readRuntimeCompiler()
    })
    try {
      const consumer = await sourceLoader.import('$:/plugins/@acme/plugin-cli-fixture/alias-consumer.ts')
      expect(await (consumer.load as (request: string) => Promise<number>)(alias), '实际执行源码动态导入').toBe(42)
    } finally {
      await sourceLoader.dispose()
    }

    const tsxPath = path.join(packageDirectory, 'src', 'fixture-component.tsx')
    const tsxSource = 'export const fixtureComponent = () => <span>tsx</span>\n'
    await fs.writeFile(tsxPath, tsxSource, 'utf8')
    const [sourceTsx] = await buildSourceModuleResources(
      [{ absolutePath: tsxPath, name: 'plugins/.plugin-cli-fixture/src/fixture-component' }],
      packageDirectory,
      (relativePath) => `$:/plugins/@acme/plugin-cli-fixture/${relativePath.replace(/^src\//, '')}`
    )
    expect(sourceTsx?.path).toBe('$:/plugins/@acme/plugin-cli-fixture/fixture-component.tsx')
    expect(sourceTsx?.type).toBe('text/tsx')
    expect(sourceTsx?.data).toBe(tsxSource)

    const entryFile = path.join(packageDirectory, 'src', 'index.ts')
    const entrySource = await fs.readFile(entryFile, 'utf8')
    await fs.writeFile(
      entryFile,
      "if (typeof document === 'undefined') throw new Error('Browser entry was evaluated by CLI')\n" + entrySource,
      'utf8'
    )
    expect((await inspectPluginPackage(packageDirectory)).errors, 'CLI 检查不得求值浏览器入口').toStrictEqual([])
    packageJson.liteWiki!.html = './src/html.ts'
    await fs.writeFile(
      path.join(packageDirectory, 'src', 'html.ts'),
      "import { definePluginHtml } from '@lite-wiki/core'\n\nexport default definePluginHtml(() => [document.createElement('noscript')])\n",
      'utf8'
    )
    await fs.writeFile(path.join(packageDirectory, 'package.json'), JSON.stringify(packageJson, null, 2), 'utf8')
    expect((await inspectPluginPackage(packageDirectory)).errors).toStrictEqual([])
    const htmlOutputDirectory = path.join(projectRoot, 'dist', '.plugin-cli-fixture-html')
    const htmlBuild = await buildPluginPackage({ outputDirectory: htmlOutputDirectory, packageDirectory })
    const htmlManifest = JSON.parse(await fs.readFile(htmlBuild.manifestFile, 'utf8')) as {
      files: readonly { path: string }[]
    }
    expect(htmlManifest.files.some(({ path: resourcePath }) => resourcePath.endsWith('/html.js'))).toBeTruthy()

    const guardedEntry = await fs.readFile(entryFile, 'utf8')
    await fs.writeFile(
      entryFile,
      guardedEntry.replace('definePlugin({', 'definePlugin({ importResolvers: [], '),
      'utf8'
    )
    expect((await inspectPluginPackage(packageDirectory)).errors.join('\n')).toMatch(
      /Runtime entry contains package or legacy field/
    )
    await fs.writeFile(entryFile, guardedEntry.replace('definePlugin({', 'definePlugin({ contentTypes: [], '), 'utf8')
    expect((await inspectPluginPackage(packageDirectory)).errors.join('\n')).toMatch(
      /Runtime entry contains package or legacy field/
    )
    await fs.writeFile(entryFile, guardedEntry, 'utf8')

    const writePackageJson = async () => {
      await fs.writeFile(path.join(packageDirectory, 'package.json'), JSON.stringify(packageJson, null, 2), 'utf8')
    }
    const buildReference = (directory: string) => {
      const pkg = loadPluginPackageSync(directory, projectRoot)
      return { definition: pkg.manifest, sourceUrl: pathToFileURL(pkg.entryFile).href, package: pkg }
    }
    // 校验分层：plugin-cli/Core 管结构，Preview 的 pattern 与跨插件重名在应用组装构建时校验。
    packageJson.liteWiki!.importResolvers = ['Documents']
    await writePackageJson()
    expect((await inspectPluginPackage(packageDirectory)).errors).toStrictEqual([])
    expect(() => resolveBuildPluginDefinitions([buildReference(packageDirectory)], projectRoot)).toThrow(
      /Invalid preview import resolver name/
    )
    packageJson.liteWiki!.importResolvers = ['']
    await writePackageJson()
    expect((await inspectPluginPackage(packageDirectory)).errors.join('\n')).toMatch(
      /Invalid Plugin Manifest import resolver/
    )
    packageJson.liteWiki!.importResolvers = 'documents'
    await writePackageJson()
    expect((await inspectPluginPackage(packageDirectory)).errors.join('\n')).toMatch(
      /liteWiki.importResolvers must be an array/
    )

    packageJson.liteWiki!.importResolvers = ['documents']
    await writePackageJson()
    const secondDirectory = path.join(projectRoot, 'plugins', '.plugin-cli-fixture-b')
    await fs.rm(secondDirectory, { recursive: true, force: true })
    await createPluginPackage({ directory: secondDirectory, pluginId: 'fixture-b' })
    const secondPackageJson = JSON.parse(await fs.readFile(path.join(secondDirectory, 'package.json'), 'utf8')) as {
      liteWiki?: { importResolvers?: unknown }
    }
    secondPackageJson.liteWiki!.importResolvers = ['documents']
    await fs.writeFile(path.join(secondDirectory, 'package.json'), JSON.stringify(secondPackageJson, null, 2), 'utf8')
    expect((await inspectPluginPackage(secondDirectory)).errors).toStrictEqual([])
    expect(() =>
      resolveBuildPluginDefinitions([buildReference(packageDirectory), buildReference(secondDirectory)], projectRoot)
    ).toThrow(/Duplicate Plugin import resolver name/)

    // contentTypes 校验分层同 importResolvers：结构归 plugin-cli/Core，pattern 与跨插件重名归应用组装构建。
    packageJson.liteWiki!.contentTypes = [{ contentType: 'Text/MDX', module: './src/fixture-handler.ts' }]
    await writePackageJson()
    expect((await inspectPluginPackage(packageDirectory)).errors).toStrictEqual([])
    expect(() => resolveBuildPluginDefinitions([buildReference(packageDirectory)], projectRoot)).toThrow(
      /Invalid preview content type/
    )
    packageJson.liteWiki!.contentTypes = [{ contentType: 'text/x-fixture', module: './src/missing-handler.ts' }]
    await writePackageJson()
    expect((await inspectPluginPackage(packageDirectory)).errors.join('\n')).toMatch(/Plugin source is missing/)
    packageJson.liteWiki!.contentTypes = [
      { contentType: 'text/x-fixture', module: './src/fixture-handler.ts' },
      { contentType: 'text/x-fixture', module: './src/fixture-handler.ts' }
    ]
    await writePackageJson()
    expect((await inspectPluginPackage(packageDirectory)).errors.join('\n')).toMatch(
      /Duplicate Plugin Manifest content type/
    )
    packageJson.liteWiki!.contentTypes = ['text/x-fixture']
    await writePackageJson()
    expect((await inspectPluginPackage(packageDirectory)).errors.join('\n')).toMatch(
      /liteWiki.contentTypes entries must be/
    )
    packageJson.liteWiki!.contentTypes = 'text/x-fixture'
    await writePackageJson()
    expect((await inspectPluginPackage(packageDirectory)).errors.join('\n')).toMatch(
      /liteWiki.contentTypes must be an array/
    )

    packageJson.liteWiki!.contentTypes = [{ contentType: 'text/x-fixture', module: './src/fixture-handler.ts' }]
    await writePackageJson()
    const secondFixtureJson = JSON.parse(await fs.readFile(path.join(secondDirectory, 'package.json'), 'utf8')) as {
      liteWiki?: { importResolvers?: unknown; contentTypes?: unknown }
    }
    secondFixtureJson.liteWiki!.importResolvers = ['fixture-docs']
    secondFixtureJson.liteWiki!.contentTypes = [{ contentType: 'text/x-fixture', module: './src/index.ts' }]
    await fs.writeFile(path.join(secondDirectory, 'package.json'), JSON.stringify(secondFixtureJson, null, 2), 'utf8')
    expect((await inspectPluginPackage(secondDirectory)).errors).toStrictEqual([])
    expect(() =>
      resolveBuildPluginDefinitions([buildReference(packageDirectory), buildReference(secondDirectory)], projectRoot)
    ).toThrow(/Duplicate Plugin content type/)
  } finally {
    expect(path.resolve(packageDirectory)).toBe(path.join(path.resolve(projectRoot), 'plugins', '.plugin-cli-fixture'))
    await fs.rm(packageDirectory, { recursive: true, force: true })
    await fs.rm(outputDirectory, { recursive: true, force: true })
    await fs.rm(sourceOutputDirectory, { recursive: true, force: true })
    await fs.rm(path.join(projectRoot, 'dist', '.plugin-cli-fixture-html'), { recursive: true, force: true })
    await fs.rm(path.join(projectRoot, 'plugins', '.plugin-cli-fixture-b'), { recursive: true, force: true })
  }
}, 180_000)

test('插件无需声明扩展即可导入 JS、CSS、JSON 和 TXT', async () => {
  const fixtureRoot = path.resolve('dist')
  await fs.mkdir(fixtureRoot, { recursive: true })
  const packageDirectory = await fs.mkdtemp(path.join(fixtureRoot, 'default-imports-'))
  const dom = new JSDOM()
  vi.stubGlobal('CSSStyleSheet', dom.window.CSSStyleSheet)
  try {
    const { manifest } = await createPluginPackage({ directory: packageDirectory, pluginId: '@acme/default-imports' })
    expect(manifest).not.toHaveProperty('contentTypes')
    expect(manifest).not.toHaveProperty('dependencyResolver')

    const note = '  纯文本\n<example>\n'
    const files = {
      'index.ts': [
        'import value from \'./value.js\'',
        'import sheet from \'./theme.css\' with { type: \'css\' }',
        'import rawModuleSheet from \'./panel.module.css\' with { type: \'css\' }',
        'import data from \'./data.json\' with { type: \'json\' }',
        'import note from \'./note.txt\' with { type: \'text\' }',
        'export const readNote = () => import(\'./later.txt\', { with: { type: \'text\' } }).then((module) => module.default)',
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
      const { entry } = JSON.parse(await fs.readFile(build.manifestFile, 'utf8')) as { entry: string }
      const store = ResourceStore.fromSnapshot(JSON.parse(await fs.readFile(build.resourceBundleFile, 'utf8')))
      if (!source) {
        const entrySource = store.getResource(entry)!.content.data
        expect(entrySource).toContain('$:/plugins/@acme/default-imports/note.txt')
        expect(entrySource).toContain('$:/plugins/@acme/default-imports/later.txt')
      }
      const loader = new RuntimeModuleLoader(createRecordCatalogFrom(store.listResources(), store.listBundles()), {
        runtimeCompiler: runtimeApi.readRuntimeCompiler()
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
        await loader.dispose()
      }
    }
  } finally {
    vi.unstubAllGlobals()
    dom.window.close()
    expect(path.dirname(path.resolve(packageDirectory))).toBe(fixtureRoot)
    await fs.rm(packageDirectory, { recursive: true, force: true })
  }
}, 180_000)
