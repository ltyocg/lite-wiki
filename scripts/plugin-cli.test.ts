import { ResourceStore } from '@lite-wiki/core'
import { createRecordCatalog, createRuntimeModuleLoader, runtimeApi } from '@lite-wiki/runtime'
import '../packages/core/src/compiler.ts'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { expect, test } from 'vitest'
import { parseRuntimeStoreItems, prepareRuntimeResources } from '../packages/boot/src/resources.ts'
import { createStoreRuntimeCatalog } from '../packages/core/src/hot-reload.ts'
import { buildSourceModuleResources } from '../packages/plugin-cli/src/build/resources.ts'
import { buildPluginPackage } from '../packages/plugin-cli/src/plugin-build.ts'
import { createPluginPackage, getPluginName, inspectPluginPackage } from '../packages/plugin-cli/src/plugin-package.ts'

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
      liteWiki?: { kind?: unknown; html?: string }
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
    }
    expect(manifest.entry).toBe('$:/plugins/@acme/plugin-cli-fixture/index.js')
    expect(manifest.resourceBundles).toBe('resource-bundles.json')
    expect(manifest.files.some(({ path: resourcePath }) => resourcePath.endsWith('/index.js'))).toBeTruthy()
    await fs.access(path.join(outputDirectory, 'system', 'plugins', '@acme', 'plugin-cli-fixture', 'layout.js'))
    const jsxArtifact = await fs.readFile(
      path.join(outputDirectory, 'system', 'plugins', '@acme', 'plugin-cli-fixture', 'jsx-reexport.js'),
      'utf8'
    )
    expect(jsxArtifact.includes('$:/plugins/@lite-wiki/react/jsx.js'), '独立构建保留依赖插件 API 的资源身份').toBe(true)
    const resourceBundles = JSON.parse(await fs.readFile(build.resourceBundleFile, 'utf8')) as readonly {
      id: string
      bundleType: string
      title?: string
      manifest?: { version?: string }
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

    const prepared = prepareRuntimeResources(parseRuntimeStoreItems(sourceBundleSnapshot))
    const alias = '@acme/plugin-cli-fixture/provider'
    const providerId = '$:/plugins/@acme/plugin-cli-fixture/nested/preview-provider.ts'
    expect(prepared.moduleAliases[alias], 'exports 别名不必与源码路径同名').toBe(providerId)
    const sourceStore = ResourceStore.fromSnapshot(sourceBundleSnapshot)
    const storeCatalog = createStoreRuntimeCatalog(sourceStore)
    expect(storeCatalog.resolve(alias)?.id, 'Core 重建资源目录时保留公开别名').toBe(providerId)
    expect(storeCatalog.resolve('@acme/plugin-cli-fixture/nested/preview-provider'), '内部路径不自动公开').toBe(null)
    const sourceLoader = createRuntimeModuleLoader(
      createRecordCatalog(prepared.records, { moduleAliases: prepared.moduleAliases }),
      {
        runtimeCompiler: runtimeApi.readRuntimeCompiler()
      }
    )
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
      'if (typeof document === \'undefined\') throw new Error(\'Browser entry was evaluated by CLI\')\n' + entrySource,
      'utf8'
    )
    expect((await inspectPluginPackage(packageDirectory)).errors, 'CLI 检查不得求值浏览器入口').toStrictEqual([])
    packageJson.liteWiki!.html = './src/html.ts'
    await fs.writeFile(
      path.join(packageDirectory, 'src', 'html.ts'),
      'import { definePluginHtml } from \'@lite-wiki/core\'\n\nexport default definePluginHtml(() => [document.createElement(\'noscript\')])\n',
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
  } finally {
    expect(path.resolve(packageDirectory)).toBe(path.join(path.resolve(projectRoot), 'plugins', '.plugin-cli-fixture'))
    await fs.rm(packageDirectory, { recursive: true, force: true })
    await fs.rm(outputDirectory, { recursive: true, force: true })
    await fs.rm(sourceOutputDirectory, { recursive: true, force: true })
    await fs.rm(path.join(projectRoot, 'dist', '.plugin-cli-fixture-html'), { recursive: true, force: true })
  }
}, 180_000)
