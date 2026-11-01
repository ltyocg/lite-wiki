import { ResourceStore } from '@lite-wiki/core'
import { createRecordCatalog, createRuntimeModuleLoader, runtimeApi } from '@lite-wiki/runtime'
import '../packages/core/src/compiler.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { parseRuntimeStoreItems, prepareRuntimeResources } from '../packages/boot/src/resources.ts'
import { createStoreRuntimeCatalog } from '../packages/core/src/hot-reload.ts'
import { buildSourceModuleResources } from '../packages/plugin-cli/src/build/resources.ts'
import { buildPluginPackage } from '../packages/plugin-cli/src/plugin-build.ts'
import { createPluginPackage, getPluginName, inspectPluginPackage } from '../packages/plugin-cli/src/plugin-package.ts'

const projectRoot = process.cwd()
const packageDirectory = path.join(projectRoot, 'plugins', '.plugin-cli-fixture')
const outputDirectory = path.join(projectRoot, 'dist', '.plugin-cli-fixture')
const sourceOutputDirectory = path.join(projectRoot, 'dist', '.plugin-cli-fixture-source')

assert.equal(getPluginName('react'), 'react')
assert.equal(getPluginName('@acme/react'), 'react')

assert.equal(path.resolve(packageDirectory), path.join(path.resolve(projectRoot), 'plugins', '.plugin-cli-fixture'))
await fs.rm(packageDirectory, { recursive: true, force: true })
await fs.rm(outputDirectory, { recursive: true, force: true })
await fs.rm(sourceOutputDirectory, { recursive: true, force: true })

try {
  const created = await createPluginPackage({
    directory: packageDirectory,
    pluginId: '@acme/plugin-cli-fixture',
    shell: true
  })
  assert.equal(created.manifest.id, '@acme/plugin-cli-fixture')
  assert.equal(created.sourceDirectory, 'plugins/.plugin-cli-fixture/src')
  const jsxSource = 'export const fixtureElement = <span>source</span>\n'
  await fs.writeFile(path.join(packageDirectory, 'src', 'fixture.jsx'), jsxSource, 'utf8')
  const packageJson = JSON.parse(await fs.readFile(path.join(packageDirectory, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
    liteWiki?: { kind?: unknown; html?: string }
    exports?: Record<string, string>
    scripts?: Record<string, string>
  }
  assert.equal(packageJson.liteWiki?.kind, 'plugin')
  assert.equal(packageJson.devDependencies?.['@lite-wiki/plugin-cli'], '^0.1.0')
  assert.equal(packageJson.scripts?.check, 'lite-wiki-plugin check .')
  assert.equal(packageJson.scripts?.build, 'lite-wiki-plugin build .')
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
  await fs.writeFile(path.join(packageDirectory, 'package.json'), JSON.stringify(packageJson, null, 2), 'utf8')
  const installedReact = path.dirname(
    createRequire(new URL('../plugins/workspace-ui/package.json', import.meta.url)).resolve('react/package.json')
  )
  await fs.mkdir(path.join(packageDirectory, 'node_modules'), { recursive: true })
  await fs.symlink(installedReact, path.join(packageDirectory, 'node_modules', 'react'), 'junction')
  await fs.writeFile(
    path.join(packageDirectory, 'src', 'jsx-reexport.ts'),
    `
    export { transpileJsxModule } from '@lite-wiki/react/jsx'
  `,
    'utf8'
  )

  const inspection = await inspectPluginPackage(packageDirectory)
  assert.deepEqual(inspection.errors, [])
  assert.deepEqual(inspection.warnings, [])

  const build = await buildPluginPackage({
    outputDirectory,
    packageDirectory
  })
  assert.equal(build.pluginId, '@acme/plugin-cli-fixture')
  assert.ok(build.fileCount >= 2)

  const manifest = JSON.parse(await fs.readFile(build.manifestFile, 'utf8')) as {
    entry: string
    files: readonly { path: string }[]
    resourceBundles: string
  }
  assert.equal(manifest.entry, '$:/plugins/@acme/plugin-cli-fixture/index.js')
  assert.equal(manifest.resourceBundles, 'resource-bundles.json')
  assert.ok(manifest.files.some(({ path: resourcePath }) => resourcePath.endsWith('/index.js')))
  await fs.access(path.join(outputDirectory, 'system', 'plugins', '@acme', 'plugin-cli-fixture', 'layout.js'))
  const jsxArtifact = await fs.readFile(
    path.join(outputDirectory, 'system', 'plugins', '@acme', 'plugin-cli-fixture', 'jsx-reexport.js'),
    'utf8'
  )
  assert.ok(jsxArtifact.includes('$:/plugins/@lite-wiki/react/jsx.js'), '独立构建保留依赖插件 API 的资源身份')
  const resourceBundles = JSON.parse(await fs.readFile(build.resourceBundleFile, 'utf8')) as readonly {
    id: string
    bundleType: string
    title?: string
    manifest?: { version?: string }
    entries: readonly { id: string }[]
  }[]
  assert.equal(resourceBundles.filter((bundle) => bundle.bundleType === 'plugin').length, 1)
  assert.ok(
    resourceBundles.some((bundle) => bundle.bundleType === 'dependency' && bundle.title === 'react'),
    'JSX 运行时以依赖 Bundle 交付'
  )
  assert.equal(resourceBundles[0]?.id, '$:/plugins/@acme/plugin-cli-fixture')
  assert.equal(resourceBundles[0]?.bundleType, 'plugin')
  assert.equal(resourceBundles[0]?.title, '@acme/plugin-cli-fixture')
  assert.equal(resourceBundles[0]?.manifest?.version, '0.1.0')
  assert.ok(resourceBundles[0]?.entries.some(({ id }) => id.endsWith('/index.js')))

  const sourceBuild = await buildPluginPackage({
    outputDirectory: sourceOutputDirectory,
    packageDirectory,
    source: true
  })
  const sourceManifest = JSON.parse(await fs.readFile(sourceBuild.manifestFile, 'utf8')) as {
    entry: string
    files: readonly { path: string }[]
  }
  assert.equal(sourceManifest.entry, '$:/plugins/@acme/plugin-cli-fixture/index.ts')
  assert.ok(sourceManifest.files.some(({ path: resourcePath }) => resourcePath.endsWith('/layout.ts')))
  const sourceBundleSnapshot = JSON.parse(await fs.readFile(sourceBuild.resourceBundleFile, 'utf8')) as readonly {
    id: string
    entries: readonly {
      id: string
      content: { data: string; mimeType: string }
      fields: Readonly<Record<string, unknown>>
    }[]
  }[]
  const sourceBundle = sourceBundleSnapshot.find(({ id }) => id === '$:/plugins/@acme/plugin-cli-fixture')
  assert.ok(sourceBundle)
  const sourceLayout = sourceBundle.entries.find(({ id }) => id.endsWith('/layout.ts'))
  assert.equal(sourceLayout?.content.mimeType, 'text/typescript')
  const layoutSource = await fs.readFile(path.join(packageDirectory, 'src', 'layout.ts'), 'utf8')
  assert.equal(sourceLayout?.content.data, layoutSource)
  const sourceJsx = sourceBundle.entries.find(({ id }) => id.endsWith('/fixture.jsx'))
  assert.equal(sourceJsx?.content.mimeType, 'text/jsx')
  assert.equal(sourceJsx?.content.data, jsxSource)
  assert.equal(sourceJsx?.fields.sourceLanguage, 'jsx')

  const prepared = prepareRuntimeResources(parseRuntimeStoreItems(sourceBundleSnapshot))
  const alias = '@acme/plugin-cli-fixture/provider'
  const providerId = '$:/plugins/@acme/plugin-cli-fixture/nested/preview-provider.ts'
  assert.equal(prepared.moduleAliases[alias], providerId, 'exports 别名不必与源码路径同名')
  const sourceStore = ResourceStore.fromSnapshot(sourceBundleSnapshot)
  const storeCatalog = createStoreRuntimeCatalog(sourceStore)
  assert.equal(storeCatalog.resolve(alias)?.id, providerId, 'Core 重建资源目录时保留公开别名')
  assert.equal(storeCatalog.resolve('@acme/plugin-cli-fixture/nested/preview-provider'), null, '内部路径不自动公开')
  const sourceLoader = createRuntimeModuleLoader(
    createRecordCatalog(prepared.records, { moduleAliases: prepared.moduleAliases }),
    {
      runtimeCompiler: runtimeApi.readRuntimeCompiler()
    }
  )
  try {
    const consumer = await sourceLoader.import('$:/plugins/@acme/plugin-cli-fixture/alias-consumer.ts')
    assert.equal(await (consumer.load as (request: string) => Promise<number>)(alias), 42, '实际执行源码动态导入')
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
  assert.equal(sourceTsx?.path, '$:/plugins/@acme/plugin-cli-fixture/fixture-component.tsx')
  assert.equal(sourceTsx?.type, 'text/tsx')
  assert.equal(sourceTsx?.data, tsxSource)

  const entryFile = path.join(packageDirectory, 'src', 'index.ts')
  const entrySource = await fs.readFile(entryFile, 'utf8')
  await fs.writeFile(
    entryFile,
    "if (typeof document === 'undefined') throw new Error('Browser entry was evaluated by CLI')\n" + entrySource,
    'utf8'
  )
  assert.deepEqual((await inspectPluginPackage(packageDirectory)).errors, [], 'CLI 检查不得求值浏览器入口')
  packageJson.liteWiki!.html = './src/html.ts'
  await fs.writeFile(
    path.join(packageDirectory, 'src', 'html.ts'),
    "import { definePluginHtml } from '@lite-wiki/core'\n\nexport default definePluginHtml(() => [document.createElement('noscript')])\n",
    'utf8'
  )
  await fs.writeFile(path.join(packageDirectory, 'package.json'), JSON.stringify(packageJson, null, 2), 'utf8')
  assert.deepEqual((await inspectPluginPackage(packageDirectory)).errors, [])
  const htmlOutputDirectory = path.join(projectRoot, 'dist', '.plugin-cli-fixture-html')
  const htmlBuild = await buildPluginPackage({ outputDirectory: htmlOutputDirectory, packageDirectory })
  const htmlManifest = JSON.parse(await fs.readFile(htmlBuild.manifestFile, 'utf8')) as {
    files: readonly { path: string }[]
  }
  assert.ok(htmlManifest.files.some(({ path: resourcePath }) => resourcePath.endsWith('/html.js')))

  console.log('插件脚手架和 HTML 输出声明检查测试通过。')
} finally {
  assert.equal(path.resolve(packageDirectory), path.join(path.resolve(projectRoot), 'plugins', '.plugin-cli-fixture'))
  await fs.rm(packageDirectory, { recursive: true, force: true })
  await fs.rm(outputDirectory, { recursive: true, force: true })
  await fs.rm(sourceOutputDirectory, { recursive: true, force: true })
  await fs.rm(path.join(projectRoot, 'dist', '.plugin-cli-fixture-html'), { recursive: true, force: true })
}
