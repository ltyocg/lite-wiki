import {
  type CoreResourceBundle,
  dependencyChunksBundleId,
  isPluginResourceBundle,
  isResourceBundle,
  ResourceStore
} from '@lite-wiki/core'
import { assertPluginContentModules } from '@lite-wiki/core/content-modules'
import {
  createRecordCatalogFrom,
  getRuntimeApi,
  precompiledModuleMimeType,
  RuntimeModuleLoader
} from '@lite-wiki/runtime'
import '../packages/core/src/platform/compiler.ts'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { createPluginPackageManager } from '../packages/core/src/platform/plugin-packages.ts'
import { collectDependencyBuildPlan } from '../tools/plugin-cli/src/build/dependencies.ts'
import { validatePluginContentModules } from '../tools/plugin-cli/src/build/hooks.ts'
import { buildSourceModuleResources } from '../tools/plugin-cli/src/build/resources.ts'
import { buildPluginPackage } from '../tools/plugin-cli/src/plugin-build.ts'
import {
  createPluginPackage,
  getPluginName,
  inspectPluginPackage,
  loadPluginPackageSync
} from '../tools/plugin-cli/src/plugin-package.ts'
import { inspectBuiltArtifact, withBuiltArtifact } from './lib/built-artifact.ts'
import { resolveFirstPartyPlugin } from './lib/first-party-plugin-catalog.ts'
import { collectApplicationPlugins } from './lib/plugin-selection.ts'

test('可选插件导入保留为公开别名：无本地包也能独立打包，类型引用不要求运行时模块', async () => {
  const root = process.cwd()
  await using temp = await fs.mkdtempDisposable(path.join(root, 'plugins', '.optional-import-'))
  const pkg = await createPluginPackage({ directory: temp.path, pluginId: '@example/optional-consumer' })
  const absent = '@example/not-on-build-host'
  const config = {
    ...pkg.packageJson,
    optionalDependencies: { [absent]: '^1.0.0', '@lite-wiki/worker-executor': 'workspace:*' }
  }
  await fs.writeFile(pkg.packageJsonPath, JSON.stringify(config))
  const entry = path.join(pkg.sourceRoot, 'activate.ts')
  const source = `import type { WorkerTaskDirectory } from '@lite-wiki/worker-executor'; export { type T } from '${absent}/types';
    export const load = () => import(\`${absent}/api\`); export default {}`
  await fs.writeFile(entry, source)
  const build = (source = false) =>
    buildPluginPackage({ packageDirectory: temp.path, outputDirectory: path.join(temp.path, 'out'), source })
  for (const sourceMode of [false, true]) {
    const built = await build(sourceMode)
    const store = ResourceStore.fromSnapshot(JSON.parse(await fs.readFile(built.resourceBundleFile, 'utf8')))
    const [bundle] = store.listBundles().filter(isPluginResourceBundle)
    expect(store.listBundles()).toHaveLength(1)
    expect(bundle.manifest.pluginDependencies).toEqual([])
    expect(bundle.manifest.optionalPluginDependencies).toEqual([absent, '@lite-wiki/worker-executor'])
    expect(store.getResource(bundle.manifest.activate!)?.content.data).toContain(`${absent}/api`)
    const loader = new RuntimeModuleLoader(createRecordCatalogFrom(store.listResources(), store.listBundles()), {
      runtimeCompiler: getRuntimeApi().readRuntimeCompiler()
    })
    try {
      expect((await loader.import(bundle.manifest.activate!)).load).toBeTypeOf('function')
    } finally {
      await loader.close()
    }
  }
  const packaged = loadPluginPackageSync(temp.path, root)
  await withBuiltArtifact(
    'optional-not-installed',
    { pluginPackages: [resolveFirstPartyPlugin('minimal-ui'), packaged] },
    (html) => {
      const { plugins, aliases } = inspectBuiltArtifact(html)
      expect(plugins.map(({ id }) => id).sort()).toEqual([pkg.manifest.id, '@lite-wiki/minimal-ui'])
      expect(aliases.has(`${absent}/api`)).toBe(false)
    }
  )
  for (const spec of [
    `import '${absent}';`,
    `export * from '${absent}/api';`,
    `import { type T, value } from '${absent}';`,
    `export { value } from '@lite-wiki/worker-executor';`,
    `const provider = require('${absent}');`
  ]) {
    await fs.writeFile(entry, `${spec}\nexport default {}`)
    await expect(build()).rejects.toThrow(/Optional plugin requires a literal dynamic import/)
  }
  await fs.writeFile(entry, `export const bad = () => import('@lite-wiki/worker-executor/private'); export default {}`)
  await expect(build(true)).rejects.toThrow(/Optional plugin export is not public/)
  await fs.writeFile(
    pkg.packageJsonPath,
    JSON.stringify({ ...config, dependencies: { ...config.dependencies, [absent]: '1' } })
  )
  expect(() => loadPluginPackageSync(temp.path, root)).toThrow(/cannot also be optional/)
}, 120_000)

test('任意插件可交付私有 Worker，应用和独立包使用相同的地址与编译格式', async () => {
  const root = process.cwd()
  await using temp = await fs.mkdtempDisposable(path.join(root, 'plugins', '.worker-fixture-'))
  const pkg = await createPluginPackage({ directory: temp.path, pluginId: '@example/background' })
  const source = (rel: string, data: string) => fs.writeFile(path.join(pkg.sourceRoot, rel), data)
  const config = {
    ...pkg.packageJson,
    liteWiki: { kind: 'plugin', worker: { entry: './src/thread.ts', modules: ['./src/task.ts'] } }
  }
  await fs.writeFile(pkg.packageJsonPath, JSON.stringify(config))
  await source('thread.ts', 'import { label } from "./shared.ts"; self.postMessage(label)')
  await source('shared.ts', 'export const label = "ready"')
  await source('task.ts', 'export const answer = 42')
  const loaded = loadPluginPackageSync(temp.path, root)
  const expected = {
    entry: '$:/plugins/@example/background/thread.js',
    modules: ['$:/plugins/@example/background/task.js']
  }
  const build = (source = false) =>
    buildPluginPackage({ packageDirectory: temp.path, outputDirectory: path.join(temp.path, 'out'), source })
  for (const sourceMode of [false, true]) {
    const built = await build(sourceMode)
    const archive = ResourceStore.fromSnapshot(JSON.parse(await fs.readFile(built.resourceBundleFile, 'utf8')))
    const [bundle] = archive.listBundles().filter(isPluginResourceBundle)
    expect(bundle.manifest.worker).toEqual(expected)
    expect(archive.getResource(expected.entry)?.content.mimeType).toBe('application/javascript')
    expect(archive.getResource(expected.modules[0])?.content.mimeType).toBe(precompiledModuleMimeType)
    expect(bundle.manifest.activate).toBeUndefined()
    expect(bundle.moduleAliases).toBeUndefined()
    expect(bundle.entries.map(({ id }) => id).sort()).toEqual([expected.entry, ...expected.modules].sort())
    await withBuiltArtifact(
      'worker-target',
      {
        pluginPackages: [resolveFirstPartyPlugin('minimal-ui'), loaded],
        sourcePlugins: sourceMode ? [loaded.manifest.id] : []
      },
      (html) => {
        const { store } = inspectBuiltArtifact(html)
        for (const entry of bundle.entries) expect(store.getResource(entry.id)?.content).toEqual(entry.content)
      }
    )
    const store = new ResourceStore([])
    for (const missing of [expected.entry, ...expected.modules]) {
      expect(() =>
        createPluginPackageManager(store).install([
          { ...bundle, entries: bundle.entries.filter(({ id }) => id !== missing) }
        ])
      ).toThrow(missing)
    }
    expect(store.revision).toBe(0)
    expect(store.exportItems()).toEqual([])
  }
  await source('thread.ts', `import '@lite-wiki/core';`)
  await expect(build()).rejects.toThrow(/Standalone Worker cannot load external modules/)
  await source('thread.ts', 'export {}')
  await source('ui.ts', `import './thread.ts'`)
  await expect(build()).rejects.toThrow(/different build target/)
  await source('ui.ts', 'export const load = (id: string) => import(id)')
  await expect(build()).rejects.toThrow(/Dynamic import must use a string literal/)
}, 120_000)

test('可选插件入口先查同名 .ts 文件，再查目录的 index.ts 和 index.tsx', async () => {
  const projectRoot = process.cwd()
  await using temporary = await fs.mkdtempDisposable(path.join(projectRoot, 'plugins', '.plugin-cli-entry-'))
  const created = await createPluginPackage({ directory: temporary.path, pluginId: 'entry-fixture' })
  const extensions = ['prepare', 'activate', 'build', 'html', 'ui', 'content-modules'] as const
  const source = "throw new Error('发现入口时不能执行源码')\n"

  for (const name of extensions) {
    await fs.writeFile(path.join(created.sourceRoot, `${name}.tsx`), source, 'utf8')
    await fs.mkdir(path.join(created.sourceRoot, name))
  }
  await fs.writeFile(path.join(created.sourceRoot, 'index.ts'), source, 'utf8')
  const withoutEntries = loadPluginPackageSync(temporary.path)
  expect(withoutEntries.manifest).not.toHaveProperty('activate')
  expect(withoutEntries.buildEntry).toBeUndefined()
  expect(withoutEntries.htmlEntry).toBeUndefined()
  expect(withoutEntries.manifest.html).toBeUndefined()
  expect(withoutEntries.manifest.ui).toBeUndefined()
  expect(withoutEntries.manifest.prepare).toBeUndefined()
  expect(withoutEntries.contentModulesEntry).toBeUndefined()

  for (const suffix of ['/index.tsx', '/index.ts', '.ts']) {
    const buildFile = path.join(created.sourceRoot, `build${suffix}`)
    const preparationFile = path.join(created.sourceRoot, `prepare${suffix}`)
    const activationFile = path.join(created.sourceRoot, `activate${suffix}`)
    const htmlFile = path.join(created.sourceRoot, `html${suffix}`)
    const uiFile = path.join(created.sourceRoot, `ui${suffix}`)
    const providerFile = path.join(created.sourceRoot, `content-modules${suffix}`)
    await fs.writeFile(buildFile, source, 'utf8')
    await fs.writeFile(preparationFile, source, 'utf8')
    await fs.writeFile(activationFile, source, 'utf8')
    await fs.writeFile(htmlFile, source, 'utf8')
    await fs.writeFile(uiFile, source, 'utf8')
    await fs.writeFile(providerFile, source, 'utf8')
    const loaded = loadPluginPackageSync(temporary.path)
    expect(loaded.buildEntry).toBe(buildFile)
    expect(loaded.prepareEntry).toBe(preparationFile)
    expect(loaded.activateEntry).toBe(activationFile)
    expect(loaded.htmlEntry).toBe(htmlFile)
    expect(loaded.contentModulesEntry).toBe(providerFile)
    expect(loaded.manifest.prepare).toBe(`$:/plugins/entry-fixture/prepare${suffix}`)
    expect(loaded.manifest.activate).toBe(`$:/plugins/entry-fixture/activate${suffix}`)
    expect(loaded.manifest.contentModules).toBe(`$:/plugins/entry-fixture/content-modules${suffix}`)
    expect(loaded.manifest.html).toBe(`$:/plugins/entry-fixture/html${suffix}`)
    expect(loaded.manifest.ui).toBe(`$:/plugins/entry-fixture/ui${suffix}`)
    expect(loaded.browserEntries).toStrictEqual([preparationFile, activationFile, htmlFile, uiFile])
  }

  expect((await inspectPluginPackage(temporary.path)).errors).toEqual([
    'Plugin prepare entry must provide a default export.',
    'Plugin activate entry must provide a default export.'
  ])
})

test('没有包脚本的插件可在包目录检查、打包并安装', async () => {
  const projectRoot = process.cwd()
  await using temporary = await fs.mkdtempDisposable(path.join(projectRoot, 'plugins', '.plugin-cli-empty-'))
  const directory = path.join(temporary.path, 'package')
  const { sourceRoot, manifest, packageJsonPath } = await createPluginPackage({ directory, pluginId: 'empty-fixture' })
  expect(await fs.readdir(sourceRoot)).toEqual([])
  await fs.rmdir(sourceRoot)
  const packageJson = JSON.parse(await fs.readFile(packageJsonPath, 'utf8')) as Record<string, unknown>
  delete packageJson.scripts
  await fs.writeFile(packageJsonPath, JSON.stringify(packageJson))

  const cli = path.join(projectRoot, 'tools', 'plugin-cli', 'src', 'cli.ts')
  const runCli = (...args: string[]) =>
    promisify(execFile)(process.execPath, ['--experimental-strip-types', cli, ...args], { cwd: directory })
  const check = await runCli('check')
  expect(check.stdout).toContain('Plugin check passed: empty-fixture')
  expect(check.stderr).not.toContain('Set scripts.')

  const outputDirectory = path.join(temporary.path, 'output')
  const build = await runCli('build', '--output', outputDirectory)
  expect(build.stdout).toContain('Plugin build completed: empty-fixture')
  const output = JSON.parse(await fs.readFile(path.join(outputDirectory, 'manifest.json'), 'utf8'))
  expect(output).not.toHaveProperty('activate')
  expect(output.files).toEqual([])
  const snapshot = JSON.parse(await fs.readFile(path.join(outputDirectory, 'resource-bundles.json'), 'utf8'))
  const store = new ResourceStore([])
  createPluginPackageManager(store).install(snapshot, { enabled: true })
  expect(store.getBundle('$:/plugins/empty-fixture')).toMatchObject({ enabled: true, entries: [], manifest })
})

test('构建拒绝内容模块入口的非函数默认导出', async () => {
  const projectRoot = process.cwd()
  await using temporary = await fs.mkdtempDisposable(path.join(projectRoot, 'plugins', '.plugin-cli-entry-'))
  const { sourceRoot } = await createPluginPackage({ directory: temporary.path, pluginId: 'invalid-provider' })
  await fs.writeFile(path.join(sourceRoot, 'content-modules.ts'), 'export default {}\n', 'utf8')
  await expect(validatePluginContentModules([loadPluginPackageSync(temporary.path)])).rejects.toThrow(
    /must default export a function \(invalid-provider\)/
  )
})

test('Node 构建宿主能执行 TSX 构建钩子并渲染 TSX 静态 HTML', async () => {
  const projectRoot = process.cwd()
  await using temporary = await fs.mkdtempDisposable(path.join(projectRoot, 'plugins', '.plugin-cli-entry-'))
  const { sourceRoot } = await createPluginPackage({ directory: temporary.path, pluginId: 'entry-fixture' })
  await fs.mkdir(path.join(sourceRoot, 'build'))
  await fs.mkdir(path.join(sourceRoot, 'html'))
  await fs.writeFile(path.join(sourceRoot, 'build', 'label.ts'), "export const label = 'fixture'\n", 'utf8')
  await fs.writeFile(
    path.join(sourceRoot, 'build', 'index.tsx'),
    `/** @jsxRuntime classic */
/** @jsx tagName */
import { definePluginBuild } from '../../../../tools/plugin-cli/src/index.ts'
import { label } from './label.ts'
function tagName(tag: string) { return tag + ':' + label }
export default definePluginBuild({
  planImplicitDependencies() { return { jsxImportSourceByPlugin: { test: <hook /> } } }
})
`,
    'utf8'
  )
  await fs.writeFile(
    path.join(sourceRoot, 'html', 'index.tsx'),
    `/** @jsxRuntime classic */
/** @jsx element */
import { definePluginHtml } from '@lite-wiki/core'
function element(tag: string, _props: unknown, text: string) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
export default definePluginHtml(() => [<noscript>TSX renderer</noscript>])
`,
    'utf8'
  )

  // Vitest 自带源码转译，用 Node 子进程直接验证实际构建宿主的加载方式。
  await promisify(execFile)(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      String.raw`
import assert from 'node:assert/strict'
import { loadPluginBuildHooks, loadPluginPackageSync } from './tools/plugin-cli/src/index.ts'
import { buildHtml } from './scripts/lib/html.ts'
import { loadBuildHtmlDefinitions } from './scripts/lib/plugin-build-definition.ts'

const pkg = loadPluginPackageSync(process.argv[1])
const [hook] = await loadPluginBuildHooks([pkg])
assert.equal(Object.isFrozen(hook), true)
assert.deepEqual(hook.planImplicitDependencies([]), { jsxImportSourceByPlugin: { test: 'hook:fixture' } })
const renderers = await loadBuildHtmlDefinitions([pkg])
assert.match(buildHtml([], '', renderers), /<noscript\b[^>]*>TSX renderer<\/noscript>/)
`,
      temporary.path
    ],
    { cwd: projectRoot, timeout: 25_000 }
  )
})

test('插件脚手架、源码模式构建、exports 别名与约定 UI、HTML 入口', async () => {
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
    await promisify(execFile)(
      process.execPath,
      [
        '--experimental-strip-types',
        './tools/plugin-cli/src/cli.ts',
        'create',
        '@acme/plugin-cli-fixture',
        '--directory',
        packageDirectory,
        '--ui'
      ],
      { cwd: projectRoot }
    )
    const created = loadPluginPackageSync(packageDirectory, projectRoot)
    expect(created.manifest.id).toBe('@acme/plugin-cli-fixture')
    expect(created.sourceDirectory).toBe('plugins/.plugin-cli-fixture/src')
    expect(created.manifest).not.toHaveProperty('activate')
    expect(created.manifest.ui).toBe('$:/plugins/@acme/plugin-cli-fixture/ui.ts')
    expect(await fs.readdir(created.sourceRoot)).toEqual(['ui.ts'])
    expect(collectApplicationPlugins([created]), '不在内置目录中的插件也能提供主界面').toEqual([created])
    const uiFile = path.join(created.sourceRoot, 'ui.ts')
    const uiTemplate = await fs.readFile(uiFile, 'utf8')
    expect(uiTemplate).toContain('export default defineApplicationUI({')
    const uiSource =
      "if (typeof document === 'undefined') throw new Error('UI entry was evaluated by CLI')\n" + uiTemplate
    await fs.writeFile(uiFile, uiSource, 'utf8')
    const entryFile = path.join(created.sourceRoot, 'activate', 'index.tsx')
    const entrySource = `import { definePluginActivation } from '@lite-wiki/core'
export const fixtureEntry = () => <span>entry</span>
export default definePluginActivation({})
`
    await fs.mkdir(path.dirname(entryFile))
    await fs.writeFile(entryFile, entrySource, 'utf8')
    const prepareFile = path.join(created.sourceRoot, 'prepare.ts')
    const prepareSource = `import { definePluginPreparation } from '@lite-wiki/core'
if (typeof document === 'undefined') throw new Error('Preparation entry was evaluated by CLI')
export default definePluginPreparation({ prepare() { return 'prepared' } })
`
    await fs.writeFile(prepareFile, prepareSource, 'utf8')
    const jsxSource = 'export const fixtureElement = <span>source</span>\n'
    await fs.writeFile(path.join(packageDirectory, 'src', 'fixture.jsx'), jsxSource, 'utf8')
    const packageJson = JSON.parse(await fs.readFile(path.join(packageDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
      liteWiki?: { kind?: unknown }
      exports?: Record<string, string>
      scripts?: Record<string, string>
    }
    expect(packageJson.liteWiki?.kind).toBe('plugin')
    expect(packageJson.devDependencies?.['@lite-wiki/plugin-cli']).toBe('^0.1.0')
    expect(packageJson.scripts?.check).toBe('lw-plugin check .')
    expect(packageJson.scripts?.build).toBe('lw-plugin build .')
    packageJson.dependencies = {
      ...packageJson.dependencies,
      '@lite-wiki/react': 'workspace:*',
      react: '^19.3.1'
    }
    packageJson.exports = {
      ...packageJson.exports,
      '.': './src/nested/preview-provider.ts',
      './jsx': './src/jsx-reexport.ts',
      './fixture': './src/fixture.jsx',
      './consumer': './src/alias-consumer.ts',
      './provider': './src/nested/preview-provider.ts'
    }
    const providerSource = `import { definePluginContentModules } from '@lite-wiki/core/content-modules'
import { compile } from '../fixture-handler.ts'
export default definePluginContentModules((request) =>
  request.kind === 'compiler' && request.contentType === 'text/x-fixture' ? compile : null
)
`
    await fs.mkdir(path.join(created.sourceRoot, 'content-modules'))
    await fs.writeFile(path.join(created.sourceRoot, 'content-modules', 'index.tsx'), providerSource, 'utf8')
    await fs.mkdir(path.join(packageDirectory, 'src', 'nested'), { recursive: true })
    await fs.writeFile(
      path.join(packageDirectory, 'src', 'nested', 'preview-provider.ts'),
      'export const answer = 42\n',
      'utf8'
    )
    await fs.writeFile(
      path.join(packageDirectory, 'src', 'alias-consumer.ts'),
      'export async function load() { return (await import("@acme/plugin-cli-fixture/provider")).answer }\n',
      'utf8'
    )
    await fs.writeFile(
      path.join(packageDirectory, 'src', 'fixture-handler.ts'),
      "export async function compile(source: string): Promise<string> {\n  return 'export default ' + JSON.stringify(source)\n}\n",
      'utf8'
    )
    await fs.writeFile(path.join(packageDirectory, 'package.json'), JSON.stringify(packageJson, null, 2), 'utf8')
    const installedReact = path.dirname(
      createRequire(new URL('../plugins/wiki-ui/package.json', import.meta.url)).resolve('react/package.json')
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

    const build = await buildPluginPackage({
      outputDirectory,
      packageDirectory
    })
    expect(build.pluginId).toBe('@acme/plugin-cli-fixture')
    expect(build.fileCount >= 2).toBeTruthy()

    const manifest = JSON.parse(await fs.readFile(build.manifestFile, 'utf8')) as {
      activate: string
      prepare: string
      ui: string
      files: readonly { path: string }[]
      resourceBundles: string
      contentModules?: string
    }
    expect(manifest.activate).toBe('$:/plugins/@acme/plugin-cli-fixture/activate/index.js')
    expect(manifest.prepare).toBe('$:/plugins/@acme/plugin-cli-fixture/prepare.js')
    expect(manifest.ui).toBe('$:/plugins/@acme/plugin-cli-fixture/ui.js')
    expect(manifest.resourceBundles).toBe('resource-bundles.json')
    expect(manifest.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: manifest.activate }),
        expect.objectContaining({ path: manifest.prepare })
      ])
    )
    const contentProviderPath = '$:/plugins/@acme/plugin-cli-fixture/content-modules/index.js'
    expect(manifest.contentModules).toBe(contentProviderPath)
    expect(manifest.files.some(({ path: resourcePath }) => resourcePath.endsWith('/fixture-handler.js'))).toBe(false)
    expect(manifest.files).toContainEqual(expect.objectContaining({ path: manifest.ui }))
    const jsxArtifact = await fs.readFile(
      path.join(outputDirectory, 'system', 'plugins', '@acme', 'plugin-cli-fixture', 'jsx-reexport.js'),
      'utf8'
    )
    expect(jsxArtifact, '独立构建导入依赖插件公开别名，而不是复制实现或绑定到对方的文件扩展名').toContain(
      '@lite-wiki/react/module-supply'
    )
    const resourceBundles = JSON.parse(await fs.readFile(build.resourceBundleFile, 'utf8')) as readonly {
      id: string
      bundleType: string
      enabled?: boolean
      title?: string
      manifest?: {
        version?: string
        pluginDependencies?: readonly string[]
        contentModules?: string
        ui?: string
        prepare?: string
        activate?: string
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
    expect(resourceBundles[0]?.enabled, '独立打包不启用插件').toBe(false)
    expect(resourceBundles[0]?.title).toBe('@acme/plugin-cli-fixture')
    expect(resourceBundles[0]?.manifest?.version).toBe('0.1.0')
    expect(resourceBundles[0]?.manifest?.pluginDependencies).toStrictEqual(['@lite-wiki/react'])
    expect(resourceBundles[0]?.manifest?.contentModules).toBe(contentProviderPath)
    expect(resourceBundles[0]?.manifest?.ui).toBe(manifest.ui)
    expect(resourceBundles[0]?.manifest?.prepare).toBe(manifest.prepare)
    expect(resourceBundles[0]?.manifest?.activate).toBe(manifest.activate)
    expect(resourceBundles[0]?.entries.some(({ id }) => id === contentProviderPath)).toBe(true)
    expect(resourceBundles[0]?.entries.map(({ id }) => id)).toEqual(
      expect.arrayContaining([manifest.prepare, manifest.activate])
    )

    const sourceBuild = await buildPluginPackage({
      outputDirectory: sourceOutputDirectory,
      packageDirectory,
      source: true
    })
    const sourceManifest = JSON.parse(await fs.readFile(sourceBuild.manifestFile, 'utf8')) as {
      activate: string
      prepare: string
      ui: string
      files: readonly { path: string }[]
    }
    expect(sourceManifest.activate).toBe('$:/plugins/@acme/plugin-cli-fixture/activate/index.tsx')
    expect(sourceManifest.prepare).toBe('$:/plugins/@acme/plugin-cli-fixture/prepare.ts')
    expect(sourceManifest.ui).toBe(created.manifest.ui)
    expect(sourceManifest.files).toContainEqual(expect.objectContaining({ path: contentProviderPath }))
    expect(sourceManifest.files).toContainEqual(expect.objectContaining({ path: sourceManifest.ui }))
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
    const sourceEntry = sourceBundle!.entries.find(({ id }) => id === sourceManifest.activate)
    expect(sourceEntry?.content).toStrictEqual({ mimeType: 'text/tsx', data: entrySource })
    const sourcePreparation = sourceBundle!.entries.find(({ id }) => id === sourceManifest.prepare)
    expect(sourcePreparation?.content).toEqual({ mimeType: 'text/typescript', data: prepareSource })
    const sourceUI = sourceBundle!.entries.find(({ id }) => id === sourceManifest.ui)
    expect(sourceUI?.content).toEqual({ mimeType: 'text/typescript', data: uiSource })
    const sourceJsx = sourceBundle!.entries.find(({ id }) => id.endsWith('/fixture.jsx'))
    expect(sourceJsx?.content.mimeType).toBe('text/jsx')
    expect(sourceJsx?.content.data).toBe(jsxSource)
    expect(sourceJsx?.fields.sourceLanguage).toBe('jsx')

    const alias = '@acme/plugin-cli-fixture/provider'
    const providerId = '$:/plugins/@acme/plugin-cli-fixture/nested/preview-provider.ts'
    const sourceStore = ResourceStore.fromSnapshot([...sourceBundleSnapshot, await fixtureContentModulesCore()])
    expect(
      sourceStore.getResource(contentProviderPath)?.content.data,
      '独立构建也不应复制宿主本地化依赖'
    ).not.toContain('i18next')
    const storeCatalog = createRecordCatalogFrom(sourceStore.listResources(), sourceStore.listBundles())
    expect(storeCatalog.resolve('@acme/plugin-cli-fixture')?.id).toBe(providerId)
    expect(storeCatalog.resolve(alias)?.id, 'exports 别名不必与源码路径同名').toBe(providerId)
    expect(storeCatalog.resolve('@acme/plugin-cli-fixture/nested/preview-provider'), '内部路径不自动公开').toBe(null)
    const sourceLoader = new RuntimeModuleLoader(storeCatalog, {
      runtimeCompiler: getRuntimeApi().readRuntimeCompiler()
    })

    try {
      const { default: provide } = await sourceLoader.import(contentProviderPath)
      assertPluginContentModules(provide)
      const compile = provide({ kind: 'compiler', contentType: 'text/x-fixture', path: 'fixture' }, undefined)
      if (typeof compile !== 'function') throw new Error('独立产物缺少编译函数')
      expect(
        await compile('fixture', {
          contentType: 'text/x-fixture',
          path: 'fixture',
          title: 'fixture',
          purpose: 'entity'
        })
      ).toBe('export default "fixture"')
      const consumer = await sourceLoader.import('$:/plugins/@acme/plugin-cli-fixture/alias-consumer.ts')
      expect(await (consumer.load as () => Promise<number>)(), '实际执行源码动态导入').toBe(42)
    } finally {
      await sourceLoader.close()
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

    await fs.writeFile(
      entryFile,
      "if (typeof document === 'undefined') throw new Error('Browser entry was evaluated by CLI')\n" + entrySource,
      'utf8'
    )
    expect((await inspectPluginPackage(packageDirectory)).errors, 'CLI 检查不得求值浏览器入口').toStrictEqual([])
    const htmlDirectory = path.join(packageDirectory, 'src', 'html')
    await fs.mkdir(htmlDirectory)
    await fs.writeFile(
      path.join(htmlDirectory, 'index.tsx'),
      "import { definePluginHtml } from '@lite-wiki/core'\n\nexport default definePluginHtml(() => [document.createElement('noscript')])\n",
      'utf8'
    )
    expect((await inspectPluginPackage(packageDirectory)).errors).toStrictEqual([])
    const htmlOutputDirectory = path.join(projectRoot, 'dist', '.plugin-cli-fixture-html')
    const htmlBuild = await buildPluginPackage({ outputDirectory: htmlOutputDirectory, packageDirectory })
    const htmlManifest = JSON.parse(await fs.readFile(htmlBuild.manifestFile, 'utf8')) as {
      html: string
      files: readonly { path: string }[]
    }
    expect(htmlManifest.html).toBe('$:/plugins/@acme/plugin-cli-fixture/html/index.js')
    expect(htmlManifest.files.some(({ path: resourcePath }) => resourcePath === htmlManifest.html)).toBeTruthy()

    const guardedEntry = await fs.readFile(entryFile, 'utf8')
    await fs.writeFile(
      entryFile,
      guardedEntry.replace('definePluginActivation({', 'definePluginActivation({ contentModules: {}, '),
      'utf8'
    )
    expect((await inspectPluginPackage(packageDirectory)).errors.join('\n')).toMatch(
      /Unsupported plugin activate descriptor field: contentModules/
    )
    await fs.writeFile(entryFile, guardedEntry, 'utf8')
    await fs.writeFile(prepareFile, 'export default () => {}', 'utf8')
    expect((await inspectPluginPackage(packageDirectory)).errors).toContain(
      'Plugin prepare entry must default-export a descriptor.'
    )
  } finally {
    expect(path.resolve(packageDirectory)).toBe(path.join(path.resolve(projectRoot), 'plugins', '.plugin-cli-fixture'))
    await fs.rm(packageDirectory, { recursive: true, force: true })
    await fs.rm(outputDirectory, { recursive: true, force: true })
    await fs.rm(sourceOutputDirectory, { recursive: true, force: true })
    await fs.rm(path.join(projectRoot, 'dist', '.plugin-cli-fixture-html'), { recursive: true, force: true })
  }
}, 180_000)

test('独立构建的插件增删只变更所有者，后装插件可使用同版依赖中原先未使用的导出', async () => {
  const projectRoot = process.cwd()
  await using temporary = await fs.mkdtempDisposable(path.join(projectRoot, 'plugins', '.dependency-graph-'))
  const dependencyName = 'fixture-shared'
  const workerDependencyName = 'fixture-worker-only'

  const build = async (pluginId: string, exportName: string, version = '1.0.0', worker = false) => {
    const packageDirectory = path.join(temporary.path, pluginId)
    const { sourceRoot } = await createPluginPackage({ directory: packageDirectory, pluginId })
    const entryFile = path.join(sourceRoot, 'activate.ts')
    const packageFile = path.join(packageDirectory, 'package.json')
    const pkg = JSON.parse(await fs.readFile(packageFile, 'utf8'))
    pkg.dependencies[dependencyName] = version
    if (worker) pkg.dependencies[workerDependencyName] = '1.0.0'
    await fs.writeFile(packageFile, JSON.stringify(pkg), 'utf8')
    const writeDependency = async (
      name: string,
      version: string,
      source: string,
      extras: Record<string, string> = {}
    ) => {
      const root = path.join(packageDirectory, 'node_modules', name)
      await fs.mkdir(root, { recursive: true })
      await fs.writeFile(
        path.join(root, 'package.json'),
        JSON.stringify({
          name,
          version,
          type: 'module',
          exports: {
            '.': './index.ts',
            ...Object.fromEntries(Object.keys(extras).map((key) => [`./${key}`, `./${key}.ts`]))
          }
        }),
        'utf8'
      )
      await fs.writeFile(path.join(root, 'index.ts'), source, 'utf8')
      for (const [fileName, content] of Object.entries(extras)) {
        await fs.writeFile(path.join(root, `${fileName}.ts`), content, 'utf8')
      }
    }
    await writeDependency(
      dependencyName,
      version,
      "export const first = { value: 10 }; export { e as later } from './part.ts';",
      {
        part: 'export function e() { return 42; }'
      }
    )
    await fs.writeFile(
      entryFile,
      `export { ${exportName} as value } from '${dependencyName}'\nexport default {}\n`,
      'utf8'
    )
    if (worker) {
      await writeDependency(
        workerDependencyName,
        '1.0.0',
        `import { e } from '${dependencyName}/part';
        const scope = {};
        scope.call = function () {
          for (var e = [], i = arguments.length; i--;) e[i] = arguments[i];
          return e[0]();
        };
        export const uniqueWorkerValue = scope.call(() => e()) === 42 ? 'marker-only-in-dependency' : null;`
      )
      await fs.writeFile(
        path.join(sourceRoot, 'content-modules.ts'),
        `
    import { definePluginContentModules } from '@lite-wiki/core/content-modules'
    export default definePluginContentModules((request) => request.kind === 'compiler'
      ? async () => (await import('${workerDependencyName}')).uniqueWorkerValue : null)
  `,
        'utf8'
      )
    }
    const result = await buildPluginPackage({
      packageDirectory,
      outputDirectory: path.join(temporary.path, 'output', pluginId)
    })
    const items = ResourceStore.fromSnapshot(
      JSON.parse(await fs.readFile(result.resourceBundleFile, 'utf8'))
    ).exportItems()
    const bundle = items.find((item) => isResourceBundle(item) && isPluginResourceBundle(item))!
    const entryId = bundle.manifest.activate
    if (!entryId) throw new Error('Fixture activation entry is missing: ' + pluginId)
    return { bundle, entryFile, entryId, items }
  }

  const a = await build('fixture-owner-a', 'first', '1.0.0', true)
  const b = await build('fixture-owner-b', 'first')
  const c = await build('fixture-owner-c', 'later')
  const incompatible = await build('fixture-owner-other-version', 'later', '2.0.0')
  const dependencyId = `$:/dependencies/${dependencyName}`
  const sharedModuleId = a.bundle.manifest.dependencyRequirements?.[dependencyName].modules[dependencyName]
  expect(sharedModuleId).toBeTypeOf('string')
  expect(b.bundle.manifest.dependencyRequirements?.[dependencyName].modules[dependencyName]).toBe(sharedModuleId)
  expect(c.bundle.manifest.dependencyRequirements?.[dependencyName].modules[dependencyName]).toBe(sharedModuleId)
  expect(a.bundle.manifest.dependencyRequirements?.[workerDependencyName]?.version).toBe('1.0.0')
  const workerSource = a.bundle.entries.find(({ id }) => id === a.bundle.manifest.contentModules)?.content.data
  expect(workerSource).toContain(workerDependencyName)
  expect(workerSource).not.toContain('marker-only-in-dependency')
  await expect(
    collectDependencyBuildPlan(
      [
        { absolutePath: a.entryFile, name: 'a' },
        { absolutePath: incompatible.entryFile, name: 'incompatible' }
      ],
      projectRoot
    )
  ).rejects.toThrow(/Conflicting dependency versions/)

  const store = new ResourceStore([await fixtureContentModulesCore()])
  expect(() =>
    createPluginPackageManager(store).install(a.items.filter(({ id }) => id !== dependencyChunksBundleId))
  ).toThrow(/Missing dependency resource/)
  expect(store.getBundle(a.bundle.id)).toBeNull()
  createPluginPackageManager(store).install(a.items)
  createPluginPackageManager(store).install(b.items)
  const chunks = store.getBundle(dependencyChunksBundleId)
  expect(chunks?.entries.length).toBeGreaterThan(0)
  const dependency = store.getBundle(dependencyId)!
  expect(dependency.entries.map(({ id }) => id)).toEqual([sharedModuleId])
  const beforeConflict = store.revision
  expect(() => createPluginPackageManager(store).install(incompatible.items)).toThrow(/Incompatible dependency/)
  expect(store.revision).toBe(beforeConflict)
  expect(store.getBundle(incompatible.bundle.id)).toBeNull()

  const catalog = () => createRecordCatalogFrom(store.listResources(), store.listBundles())
  const loader = new RuntimeModuleLoader(catalog(), { runtimeCompiler: getRuntimeApi().readRuntimeCompiler() })
  try {
    const bExports = await loader.import(b.entryId)
    expect(bExports.value).toBe((await loader.import(a.entryId)).value)
    const { default: provide } = await loader.import(a.bundle.manifest.contentModules!)
    assertPluginContentModules(provide)
    const compile = provide({ kind: 'compiler', contentType: 'fixture', path: 'fixture' }, undefined)
    expect(
      typeof compile === 'function' &&
        (await compile('', { contentType: 'fixture', path: 'fixture', purpose: 'entity', title: 'fixture' }))
    ).toBe('marker-only-in-dependency')

    const entry = store.getResource(a.entryId)!
    store.writeResource(entry.id, { content: entry.content, fields: { changed: true } })
    expect(store.getResourceVersions(entry.id)).toHaveLength(2)
    createPluginPackageManager(store).uninstall(a.bundle.manifest.id)
    await loader.update(catalog())
    expect(store.listResources({ prefix: `${a.bundle.id}/` })).toHaveLength(0)
    expect(store.getBundle(dependencyId)).toStrictEqual(dependency)
    expect(store.getBundle(dependencyChunksBundleId)).toStrictEqual(chunks)
    expect(await loader.import(b.entryId)).toBe(bExports)

    // 不提供 vendor 文件，新装插件仍能使用首次构建的入口中尚未用过的导出。
    createPluginPackageManager(store).install([c.bundle])
    await loader.update(catalog())
    const { value: later } = await loader.import(c.entryId)
    expect((later as () => number)()).toBe(42)
    expect(await loader.import(b.entryId)).toBe(bExports)
    expect(store.getBundle(dependencyId)).toStrictEqual(dependency)
  } finally {
    await loader.close()
  }
})

async function fixtureContentModulesCore(): Promise<CoreResourceBundle> {
  const id = '$:/core/content-modules.ts'
  return {
    id: '$:/core',
    bundleType: 'core',
    moduleAliases: { '@lite-wiki/core/content-modules': id },
    entries: [
      {
        id,
        fields: {},
        content: {
          mimeType: 'text/typescript',
          data: await fs.readFile(createRequire(import.meta.url).resolve('@lite-wiki/core/content-modules'), 'utf8')
        }
      }
    ]
  }
}
