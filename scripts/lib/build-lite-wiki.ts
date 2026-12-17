import { flattenStoreItems, type PluginManifest, type StoreItem } from '@lite-wiki/core'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  buildCodeArtifacts,
  buildDependencyArtifacts,
  type BuiltCodeArtifact,
  hasRuntimeCode
} from '../../tools/plugin-cli/src/build/code-artifacts.ts'
import { collectSourceFiles } from '../../tools/plugin-cli/src/build/collect.ts'
import {
  assertDependencyDeclarations,
  collectDependencyBuildPlan,
  createDependencyDeclarations,
  createDependencyResolver
} from '../../tools/plugin-cli/src/build/dependencies.ts'
import {
  collectImplicitDependencyPlan,
  collectModuleBuildPlugins,
  loadPluginBuildHooks,
  validatePluginContentModules
} from '../../tools/plugin-cli/src/build/hooks.ts'
import { createPluginSourcePathMapper, normalizePath, toBootPath } from '../../tools/plugin-cli/src/build/paths.ts'
import {
  buildResourceBundleItems,
  collectPackageModuleAliases
} from '../../tools/plugin-cli/src/build/resource-bundles.ts'
import {
  buildResourceComponents,
  type BuildResourceEntry,
  buildSourceModuleResources
} from '../../tools/plugin-cli/src/build/resources.ts'
import { createLiteWikiBuildPlugin } from '../../tools/plugin-cli/src/build/rolldown-plugin.ts'
import { createSourceTextCache } from '../../tools/plugin-cli/src/build/source-cache.ts'
import { buildPluginWorkerArtifacts, collectPluginTargets } from '../../tools/plugin-cli/src/build/worker-artifacts.ts'
import { resourceTypes } from '../../tools/plugin-cli/src/plugin-build.ts'
import {
  type LiteWikiPackageJson,
  type LoadedPluginPackage,
  projectPluginManifest
} from '../../tools/plugin-cli/src/plugin-package.ts'
import { loadApplicationContent } from './application-content.ts'
import { assertRuntimeResourceReferences } from './checks.ts'
import { defaultFirstPartyPluginRoots } from './first-party-plugin-catalog.ts'
import { buildHtml } from './html.ts'
import { loadBuildHtmlDefinitions, resolveBuildPluginDefinitions } from './plugin-build-definition.ts'
import { collectApplicationPlugins } from './plugin-selection.ts'

export type LiteWikiBuildOptions = {
  outputFileName?: string
  /** 交给插件快照改写钩子的口令。 */
  password?: string
  pluginPackages?: readonly LoadedPluginPackage[]
  rootDir?: string
  sourcePlugins?: readonly string[]
}

export async function buildLiteWiki(options?: LiteWikiBuildOptions): Promise<string> {
  const rootDir = options?.rootDir ?? process.cwd()
  const outputFileName = normalizeOutputFileName(options?.outputFileName)
  const packages = collectApplicationPlugins(options?.pluginPackages ?? defaultFirstPartyPluginRoots)
  const sourcePluginIds = new Set(options?.sourcePlugins ?? [])
  const plugins = packages.map(({ manifest }) => ({
    manifest: projectPluginManifest(manifest, sourcePluginIds.has(manifest.id)),
    enabled: true
  }))
  const selectedPluginIds = new Set(plugins.map(({ manifest }) => manifest.id))
  for (const pluginId of sourcePluginIds) {
    if (!selectedPluginIds.has(pluginId)) throw new Error(`源码模式指定了未选择的插件：${pluginId}`)
  }
  const sourceRootDir = rootDir
  const coreSourceDirectory = 'packages/core/src'
  const corePackageDir = path.join(rootDir, 'packages', 'core')
  const coreSourceDir = path.join(corePackageDir, 'src')
  const buildPluginDefinitions = resolveBuildPluginDefinitions(packages, rootDir)
  const sourcePathMapper = createPluginSourcePathMapper(buildPluginDefinitions, {
    preserveExtensionsForPluginIds: sourcePluginIds,
    systemMappings: [{ sourceDirectory: coreSourceDirectory, outputDirectory: '' }]
  })
  await validatePluginContentModules(packages)
  const buildHooks = await loadPluginBuildHooks(packages)
  const htmlDefinitions = await loadBuildHtmlDefinitions(packages)
  const bootFile = path.join(rootDir, 'packages', 'boot', 'src', 'index.ts')
  const compilerFile = path.join(coreSourceDir, 'platform', 'compiler.ts')
  const distDir = path.join(rootDir, 'dist')
  const outputFile = path.join(distDir, outputFileName)
  const selectedPluginSourceDirectories = new Set(
    buildPluginDefinitions.map((plugin) => normalizePath(plugin.sourceDirectory))
  )
  const includesWikiDomain = selectedPluginIds.has('@lite-wiki/wiki-domain')
  const localContent = includesWikiDomain ? await loadApplicationContent(rootDir) : []
  const roots = [
    path.join(coreSourceDir, 'index.ts'),
    path.join(coreSourceDir, 'main.ts'),
    // 提供者契约始终可用，独立包不复制声明函数。
    path.join(coreSourceDir, 'content-modules.ts'),
    ...buildPluginDefinitions.flatMap((plugin) => plugin.browserEntries)
  ]
  // 模块闭包收集、依赖声明校验和构建计划分析共用一次读盘与解析。
  const sourceCache = createSourceTextCache()
  const graphOptions = {
    rootDirectory: rootDir,
    packageIds: new Set(['@lite-wiki/core', ...buildPluginDefinitions.map((plugin) => plugin.id)]),
    pluginSourceDirectories: packages.map(({ sourceRoot }) => sourceRoot),
    excludedFiles: new Set(buildPluginDefinitions.flatMap((plugin) => (plugin.buildEntry ? [plugin.buildEntry] : []))),
    sourceCache
  }
  const targets = await collectPluginTargets(buildPluginDefinitions, roots, graphOptions)
  const moduleEntries = targets.browserGraph.filter((entry) => entry.absolutePath !== compilerFile)
  const corePackage = JSON.parse(
    await fs.readFile(path.join(corePackageDir, 'package.json'), 'utf8')
  ) as LiteWikiPackageJson
  const dependencyDeclarations = createDependencyDeclarations(buildPluginDefinitions, corePackage.dependencies ?? {})
  const dependencyResolver = createDependencyResolver()
  await assertDependencyDeclarations(
    [
      ...moduleEntries,
      ...targets.workerModuleGraph,
      { absolutePath: compilerFile, name: `${coreSourceDirectory}/platform/compiler` }
    ],
    rootDir,
    dependencyDeclarations,
    sourceCache,
    dependencyResolver
  )
  const implicitPlan = collectImplicitDependencyPlan(buildHooks, buildPluginDefinitions)
  const jsxImportSourceByPlugin = implicitPlan.jsxImportSourceByPlugin
  const compilerRuntimeByPlugin = implicitPlan.compilerRuntimeByPlugin
  const reactPluginDirectories = [
    ...new Set(
      Object.keys(jsxImportSourceByPlugin)
        .map((id) => buildPluginDefinitions.find((plugin) => plugin.id === id))
        .filter((plugin): plugin is (typeof buildPluginDefinitions)[number] => plugin !== undefined)
        .map((plugin) => normalizePath(plugin.sourceDirectory))
    )
  ]
  const moduleBuildPlugins = collectModuleBuildPlugins(buildHooks, {
    srcDir: sourceRootDir,
    sourceDirectories: reactPluginDirectories
  })
  const dependencyBuildPlan = await collectDependencyBuildPlan(
    [...moduleEntries, ...targets.workerModuleGraph],
    rootDir,
    {
      compilerRuntimeByPlugin,
      dependencyDeclarations,
      jsxImportSourceByPlugin,
      resolver: dependencyResolver,
      sourceCache
    }
  )
  const externalOptions = {
    externalSpecifiers: new Set(dependencyBuildPlan.externalSpecifiers),
    externalApplicationPackages: graphOptions.packageIds,
    pluginSourceDirectories: buildPluginDefinitions.map(({ sourceDirectory }) => path.resolve(rootDir, sourceDirectory))
  }
  const sourceModuleEntries = moduleEntries.filter((entry) =>
    isSourcePluginEntry(entry, buildPluginDefinitions, sourcePluginIds, rootDir)
  )
  const sourceModuleEntrySet = new Set(sourceModuleEntries)
  const compiledModuleEntries = moduleEntries.filter(
    (entry) => !sourceModuleEntrySet.has(entry) && !targets.providerSources.has(entry.absolutePath)
  )
  const sourceModuleResources = await buildSourceModuleResources(sourceModuleEntries, sourceRootDir, sourcePathMapper)
  const workerPathMapper = createPluginSourcePathMapper(buildPluginDefinitions, {
    systemMappings: [{ sourceDirectory: coreSourceDirectory, outputDirectory: '' }]
  })
  // 各类代码产物互不依赖，并行构建。
  const [bootArtifacts, runtimeCompilerArtifacts, moduleArtifacts, workerArtifacts] = await Promise.all([
    buildCodeArtifacts({
      distDir,
      entries: [{ absolutePath: bootFile, name: 'index' }],
      external: [],
      format: 'es',
      pathMapper: toBootPath,
      plugins: [
        createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, {
          externalizeInternalModules: false
        })
      ],
      rootDir
    }),
    buildCodeArtifacts({
      distDir,
      entries: [{ absolutePath: compilerFile, name: `${coreSourceDirectory}/platform/compiler` }],
      external: [],
      format: 'iife',
      pathMapper: sourcePathMapper,
      plugins: [
        createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, {
          externalizeInternalModules: false
        })
      ],
      rootDir
    }),
    buildCodeArtifacts({
      distDir,
      entries: compiledModuleEntries,
      external: dependencyBuildPlan.externalSpecifiers,
      pathMapper: sourcePathMapper,
      plugins: [...moduleBuildPlugins, createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, externalOptions)],
      rootDir
    }),
    buildPluginWorkerArtifacts(targets, {
      rootDir,
      distDir,
      pathMapper: workerPathMapper,
      specifiers: dependencyBuildPlan.externalSpecifiers,
      externalOptions
    })
  ])
  const dependencyEntries = toResourceEntries(await buildDependencyArtifacts(dependencyBuildPlan, rootDir, distDir))
  const resourceDirectories = [
    coreSourceDir,
    ...buildPluginDefinitions.map((plugin) => path.join(rootDir, plugin.sourceDirectory))
  ].filter((directory) => existsSync(directory))
  const resourceExtensions = new Set(resourceTypes.keys())
  const resourceFiles = (
    await Promise.all(resourceDirectories.map((directory) => collectSourceFiles(directory, resourceExtensions)))
  )
    .flat()
    .filter((absolutePath) =>
      isSelectedModuleEntry(
        normalizePath(path.relative(sourceRootDir, absolutePath)),
        selectedPluginSourceDirectories,
        coreSourceDirectory
      )
    )
    .toSorted((a, b) => a.localeCompare(b))
  const sourceResourceFiles = resourceFiles.filter((absolutePath) =>
    isSourcePluginEntry(
      {
        absolutePath,
        name: normalizePath(path.relative(sourceRootDir, absolutePath))
      },
      buildPluginDefinitions,
      sourcePluginIds,
      rootDir
    )
  )
  const sourceResourceFileSet = new Set(sourceResourceFiles)
  const compiledResourceFiles = resourceFiles.filter((absolutePath) => !sourceResourceFileSet.has(absolutePath))
  const [resourceComponents, sourceResourceComponents] = await Promise.all([
    buildResourceComponents(compiledResourceFiles, sourceRootDir, resourceTypes, {
      minify: true,
      pathMapper: sourcePathMapper
    }),
    buildResourceComponents(sourceResourceFiles, sourceRootDir, resourceTypes, {
      minify: false,
      pathMapper: sourcePathMapper,
      preserveSource: true
    })
  ])
  const applicationEntries = [
    ...toResourceEntries(moduleArtifacts.filter(hasRuntimeCode)),
    ...sourceModuleResources,
    ...toResourceEntries(runtimeCompilerArtifacts),
    ...resourceComponents,
    ...sourceResourceComponents,
    ...toResourceEntries(workerArtifacts),
    ...localContent
  ]
  // 显式 Bundle 的条目沿用输入顺序；其余资源仍按路径排序。
  const allApplicationResourceEntries = [
    ...applicationEntries.filter((entry) => !entry.bundle).toSorted((a, b) => a.path.localeCompare(b.path)),
    ...applicationEntries.filter((entry) => entry.bundle)
  ]
  const bundledEntries = [...allApplicationResourceEntries, ...dependencyEntries]
  let resourceItems: readonly StoreItem[] = buildResourceBundleItems(bundledEntries, {
    dependencyVersions: dependencyBuildPlan.versions,
    plugins: plugins.map(({ enabled, manifest }) => ({
      enabled,
      manifest: { ...manifest, dependencyRequirements: dependencyBuildPlan.requirementsByPlugin[manifest.id] }
    })),
    moduleAliases: await collectPackageModuleAliases(
      [path.join(rootDir, 'packages', 'core'), ...buildPluginDefinitions.map((plugin) => plugin.packageDirectory)],
      rootDir,
      sourcePathMapper,
      new Set(bundledEntries.map((entry) => entry.path))
    )
  })
  // 插件在交付前改写应用快照；后续校验和 HTML 组装只使用改写后的快照。
  for (const hook of buildHooks) {
    if (!hook.transformStoreItems) continue
    const transformed = await hook.transformStoreItems({ items: resourceItems, password: options?.password })
    if (!Array.isArray(transformed)) throw new Error('插件快照改写钩子必须返回 StoreItem 数组。')
    resourceItems = transformed
  }
  // 校验最终进入 Bundle 的资源，而不是尚未经过 Bundle 归属处理的中间条目。
  assertRuntimeResourceReferences(flattenStoreItems(resourceItems))
  await fs.mkdir(distDir, { recursive: true })
  const html = buildHtml(resourceItems, extractBootScript(bootArtifacts), htmlDefinitions)
  await fs.writeFile(outputFile, html, 'utf8')
  return outputFile
}

function normalizeOutputFileName(value: string | undefined): string {
  const fileName = value?.trim() || 'lite-wiki.html'
  if (fileName.includes('/') || fileName.includes('\\') || fileName === '.' || fileName === '..') {
    throw new Error(`构建产物名称必须是单个 HTML 文件名：${fileName}`)
  }
  if (!fileName.toLowerCase().endsWith('.html')) {
    throw new Error(`构建产物名称必须以 .html 结尾：${fileName}`)
  }
  return fileName
}

function isSelectedModuleEntry(
  entryName: string,
  selectedPluginSourceDirectories: ReadonlySet<string>,
  coreSourceDirectory: string
): boolean {
  const normalizedName = normalizePath(entryName)
  if (normalizedName === coreSourceDirectory || normalizedName.startsWith(`${coreSourceDirectory}/`)) return true
  for (const directory of selectedPluginSourceDirectories) {
    if (normalizedName === directory || normalizedName.startsWith(`${directory}/`)) return true
  }
  return false
}

function isSourcePluginEntry(
  entry: { absolutePath: string; name: string },
  pluginDefinitions: readonly (PluginManifest & { sourceDirectory: string })[],
  sourcePluginIds: ReadonlySet<string>,
  rootDir: string
): boolean {
  if (sourcePluginIds.size === 0) return false
  const entryName = normalizePath(path.relative(rootDir, entry.absolutePath))
  return pluginDefinitions
    .filter((plugin) => sourcePluginIds.has(plugin.id))
    .toSorted((left, right) => right.sourceDirectory.length - left.sourceDirectory.length)
    .some(
      (plugin) =>
        entryName === plugin.sourceDirectory || entryName.startsWith(`${normalizePath(plugin.sourceDirectory)}/`)
    )
}

function toResourceEntries(artifacts: BuiltCodeArtifact[]): BuildResourceEntry[] {
  return artifacts.map(({ fileName: _, ...component }) => component)
}

function extractBootScript(artifacts: BuiltCodeArtifact[]): string {
  const bootArtifact = artifacts.find((artifact) => artifact.fileName === 'index.js')
  if (!bootArtifact) throw new Error('无法生成 boot 脚本。')
  const extraArtifacts = artifacts.filter((artifact) => artifact.fileName !== bootArtifact.fileName)
  if (extraArtifacts.length > 0)
    throw new Error(`boot 脚本不能依赖额外 chunk：${extraArtifacts.map((artifact) => artifact.fileName).join(', ')}`)
  return bootArtifact.data.trim()
}
