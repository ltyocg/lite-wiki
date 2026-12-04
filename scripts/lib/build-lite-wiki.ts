import { flattenStoreItems, type PluginManifest } from '@lite-wiki/core'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  buildCodeArtifacts,
  buildDependencyArtifacts,
  type BuiltCodeArtifact,
  hasRuntimeCode
} from '../../packages/plugin-cli/src/build/code-artifacts.ts'
import { collectModuleGraph, collectSourceFiles } from '../../packages/plugin-cli/src/build/collect.ts'
import {
  assertDependencyDeclarations,
  collectDependencyBuildPlan,
  createDependencyDeclarations
} from '../../packages/plugin-cli/src/build/dependencies.ts'
import {
  collectImplicitDependencyPlan,
  collectModuleBuildPlugins,
  loadPluginBuildHooks,
  validatePluginContentModules
} from '../../packages/plugin-cli/src/build/hooks.ts'
import {
  createPluginSourcePathMapper,
  createPluginWorkerEntries,
  normalizePath,
  toBootPath
} from '../../packages/plugin-cli/src/build/paths.ts'
import {
  buildResourceBundleItems,
  collectPackageModuleAliases
} from '../../packages/plugin-cli/src/build/resource-bundles.ts'
import {
  buildResourceComponents,
  type BuildResourceEntry,
  buildSourceModuleResources
} from '../../packages/plugin-cli/src/build/resources.ts'
import { createLiteWikiBuildPlugin } from '../../packages/plugin-cli/src/build/rolldown-plugin.ts'
import {
  type LiteWikiPackageJson,
  type LoadedPluginPackage,
  projectPluginManifest
} from '../../packages/plugin-cli/src/plugin-package.ts'
import { loadApplicationContent } from './application-content.ts'
import { assertNoDuplicateVirtualPaths, assertRuntimeResourceReferences } from './checks.ts'
import { defaultFirstPartyPluginRoots } from './first-party-plugin-catalog.ts'
import { buildHtml } from './html.ts'
import { loadBuildHtmlDefinitions, resolveBuildPluginDefinitions } from './plugin-build-definition.ts'
import { collectApplicationPlugins } from './plugin-selection.ts'

const resourceTypes = new Map<string, string>([
  ['.json', 'application/json'],
  ['.css', 'text/css'],
  ['.txt', 'text/plain']
])

export type LiteWikiBuildOptions = {
  outputFileName?: string
  pluginPackages?: readonly LoadedPluginPackage[]
  rootDir?: string
  sourcePlugins?: readonly string[]
}

const appIgnoredResourceDirectories = new Set([
  '.git',
  '.idea',
  'dist',
  'docs',
  'node_modules',
  'scripts',
  'tmp',
  'var'
])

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
  const runBuild = async (): Promise<string> => {
    const bootFile = path.join(rootDir, 'packages', 'boot', 'src', 'index.ts')
    const compilerFile = path.join(coreSourceDir, 'platform', 'compiler.ts')
    // Core 自带的预览编译 Worker：入口打 IIFE，编译核心打自包含 ES 模块（Worker 内按 ResourceId 加载）。
    const previewWorkerFile = path.join(coreSourceDir, 'preview', 'worker.ts')
    const previewCompilerFile = path.join(coreSourceDir, 'preview', 'compiler.ts')
    // 入口名用仓库相对路径，让 sourcePathMapper 的 systemMappings 产出与源码位置一致的 ResourceId。
    const coreWorkerEntries = [
      { absolutePath: previewWorkerFile, name: `${coreSourceDirectory}/preview/worker` },
      { absolutePath: previewCompilerFile, name: `${coreSourceDirectory}/preview/compiler` }
    ]
    const coreWorkerPaths = new Set(coreWorkerEntries.map((entry) => entry.absolutePath))
    const distDir = path.join(rootDir, 'dist')
    const outputFile = path.join(distDir, outputFileName)
    const selectedPluginSourceDirectories = new Set(
      buildPluginDefinitions.map((plugin) => normalizePath(plugin.sourceDirectory))
    )
    const selectedPluginIds = new Set(buildPluginDefinitions.map((plugin) => plugin.id))
    const includesWikiDomain = selectedPluginIds.has('@lite-wiki/wiki-domain')
    const localContent = includesWikiDomain ? await loadApplicationContent(rootDir) : []
    const workerRuntimeEntries = createPluginWorkerEntries(buildPluginDefinitions, rootDir)
    const roots = [
      path.join(coreSourceDir, 'index.ts'),
      path.join(coreSourceDir, 'application', 'main.ts'),
      ...buildPluginDefinitions.flatMap((plugin) => plugin.browserEntries)
    ]
    const graphOptions = {
      rootDirectory: rootDir,
      packageIds: new Set(['@lite-wiki/core', ...buildPluginDefinitions.map((plugin) => plugin.id)]),
      excludedFiles: new Set(buildPluginDefinitions.flatMap((plugin) => (plugin.buildEntry ? [plugin.buildEntry] : [])))
    }
    const [browserGraph, workerGraph] = await Promise.all([
      collectModuleGraph(roots, graphOptions),
      collectModuleGraph(
        workerRuntimeEntries.map(({ absolutePath }) => absolutePath),
        { ...graphOptions, packageIds: new Set() }
      )
    ])
    const moduleEntries = browserGraph.filter(
      (entry) => entry.absolutePath !== compilerFile && !coreWorkerPaths.has(entry.absolutePath)
    )
    const corePackage = JSON.parse(
      await fs.readFile(path.join(corePackageDir, 'package.json'), 'utf8')
    ) as LiteWikiPackageJson
    const dependencyDeclarations = createDependencyDeclarations(buildPluginDefinitions, corePackage.dependencies ?? {})
    await assertDependencyDeclarations(
      [
        ...moduleEntries,
        ...workerGraph,
        { absolutePath: compilerFile, name: `${coreSourceDirectory}/platform/compiler` },
        ...coreWorkerEntries
      ],
      rootDir,
      dependencyDeclarations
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
    const dependencyBuildPlan = await collectDependencyBuildPlan([...moduleEntries, ...workerGraph], rootDir, {
      compilerRuntimeByPlugin,
      dependencyDeclarations,
      jsxImportSourceByPlugin
    })
    const externalOptions = {
      externalSpecifiers: new Set(dependencyBuildPlan.specifiers),
      externalApplicationPackages: graphOptions.packageIds,
      pluginSourceDirectories: buildPluginDefinitions.map(({ sourceDirectory }) =>
        path.resolve(rootDir, sourceDirectory)
      )
    }
    const sourceModuleEntries = moduleEntries.filter((entry) =>
      isSourcePluginEntry(entry, buildPluginDefinitions, sourcePluginIds, rootDir)
    )
    const sourceModuleEntrySet = new Set(sourceModuleEntries)
    const compiledModuleEntries = moduleEntries.filter((entry) => !sourceModuleEntrySet.has(entry))
    const sourceModuleResources = await buildSourceModuleResources(sourceModuleEntries, sourceRootDir, sourcePathMapper)
    const bootArtifacts = await buildCodeArtifacts({
      distDir,
      entries: [{ absolutePath: bootFile, name: 'index' }],
      external: [],
      pathMapper: toBootPath,
      plugins: [
        createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, {
          externalizeInternalModules: false
        })
      ],
      rootDir
    })
    const runtimeCompilerArtifacts = await buildCodeArtifacts({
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
    })
    const moduleArtifacts = await buildCodeArtifacts({
      distDir,
      entries: compiledModuleEntries.filter(
        (entry) => entry.absolutePath !== path.join(coreSourceDir, 'application', 'main.ts')
      ),
      external: dependencyBuildPlan.specifiers,
      pathMapper: sourcePathMapper,
      plugins: [...moduleBuildPlugins, createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, externalOptions)],
      rootDir
    })
    const coreMainArtifacts = await buildCodeArtifacts({
      distDir,
      entries: moduleEntries.filter(
        (entry) => entry.absolutePath === path.join(coreSourceDir, 'application', 'main.ts')
      ),
      external: dependencyBuildPlan.specifiers,
      format: 'es',
      pathMapper: sourcePathMapper,
      plugins: [...moduleBuildPlugins, createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, externalOptions)],
      rootDir
    })
    const workerPathMapper = createPluginSourcePathMapper(buildPluginDefinitions, {
      systemMappings: [{ sourceDirectory: coreSourceDirectory, outputDirectory: '' }]
    })
    const workerRuntimeArtifacts = workerRuntimeEntries.length
      ? await buildCodeArtifacts({
          distDir,
          entries: workerRuntimeEntries,
          external: dependencyBuildPlan.specifiers,
          format: 'es',
          pathMapper: workerPathMapper,
          plugins: [
            createLiteWikiBuildPlugin(sourceRootDir, workerPathMapper, {
              ...externalOptions,
              externalizeInternalModules: false
            })
          ],
          rootDir
        })
      : []
    const previewWorkerArtifacts = await buildCodeArtifacts({
      distDir,
      entries: [coreWorkerEntries[0]],
      external: [],
      format: 'iife',
      pathMapper: workerPathMapper,
      plugins: [
        createLiteWikiBuildPlugin(sourceRootDir, workerPathMapper, {
          externalizeInternalModules: false
        })
      ],
      rootDir
    })
    const previewCompilerArtifacts = await buildCodeArtifacts({
      distDir,
      entries: [coreWorkerEntries[1]],
      external: [],
      format: 'es',
      pathMapper: workerPathMapper,
      plugins: [
        createLiteWikiBuildPlugin(sourceRootDir, workerPathMapper, {
          externalizeInternalModules: false
        })
      ],
      rootDir
    })
    const dependencyEntries = toResourceEntries(await buildDependencyArtifacts(dependencyBuildPlan, rootDir, distDir))
    const resourceFiles = (
      await collectSourceFiles(sourceRootDir, new Set(resourceTypes.keys()), {
        ignoredDirectories: appIgnoredResourceDirectories
      })
    ).filter((absolutePath) =>
      isSelectedModuleEntry(
        normalizePath(path.relative(sourceRootDir, absolutePath)),
        selectedPluginSourceDirectories,
        coreSourceDirectory
      )
    )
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
    const generatedEntries = mergeWorkerEntries(
      [
        ...toResourceEntries(moduleArtifacts.filter(hasRuntimeCode)),
        ...sourceModuleResources,
        ...toResourceEntries(coreMainArtifacts),
        ...toResourceEntries(runtimeCompilerArtifacts),
        ...toResourceEntries(previewWorkerArtifacts),
        ...toResourceEntries(previewCompilerArtifacts),
        ...resourceComponents,
        ...sourceResourceComponents
      ],
      toResourceEntries(workerRuntimeArtifacts)
    )
    const applicationEntries = [...generatedEntries, ...localContent]
    // 显式 Bundle 的条目沿用输入顺序；其余资源仍按路径排序。
    const allApplicationResourceEntries = [
      ...applicationEntries.filter((entry) => !entry.bundle).toSorted((a, b) => a.path.localeCompare(b.path)),
      ...applicationEntries.filter((entry) => entry.bundle)
    ]
    const bundledEntries = [...allApplicationResourceEntries, ...dependencyEntries]
    assertNoDuplicateVirtualPaths(bundledEntries.map(({ path }) => path))
    const resourceItems = buildResourceBundleItems(bundledEntries, {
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
    // 校验最终进入 Bundle 的资源，而不是尚未经过 Bundle 归属处理的中间条目。
    assertRuntimeResourceReferences(flattenStoreItems(resourceItems))
    await fs.mkdir(distDir, { recursive: true })
    const html = buildHtml(resourceItems, extractBootScript(bootArtifacts), htmlDefinitions)
    await fs.writeFile(outputFile, html, 'utf8')
    return outputFile
  }
  return runBuild()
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

function mergeWorkerEntries(entries: BuildResourceEntry[], workerEntries: BuildResourceEntry[]): BuildResourceEntry[] {
  assertNoDuplicateVirtualPaths(entries.map(({ path }) => path))
  assertNoDuplicateVirtualPaths(workerEntries.map(({ path }) => path))
  // 同一插件入口可同时出现在浏览器图和 Worker 图，使用自包含的 Worker 版本。
  const resourcesByPath = new Map(entries.map((entry) => [entry.path, entry]))
  for (const entry of workerEntries) resourcesByPath.set(entry.path, entry)
  return [...resourcesByPath.values()]
}

function extractBootScript(artifacts: BuiltCodeArtifact[]): string {
  const bootArtifact = artifacts.find((artifact) => artifact.fileName === 'index.js')
  if (!bootArtifact) throw new Error('无法生成 boot 脚本。')
  const extraArtifacts = artifacts.filter((artifact) => artifact.fileName !== bootArtifact.fileName)
  if (extraArtifacts.length > 0)
    throw new Error(`boot 脚本不能依赖额外 chunk：${extraArtifacts.map((artifact) => artifact.fileName).join(', ')}`)
  return bootArtifact.data.trim()
}
