import { flattenStoreItems, type Plugin, type PluginWorker } from '@lite-wiki/core'
import { instrumentReactRefresh } from '@lite-wiki/react-refresh-transform/transform'
import { systemMainPath } from '@lite-wiki/runtime'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  buildCodeArtifacts,
  type BuiltCodeArtifact,
  hasRuntimeCode,
} from '../../packages/plugin-cli/src/build/code-artifacts.ts'
import {
  collectModuleEntries,
  collectSourceFiles,
  sourceModuleExtensions,
} from '../../packages/plugin-cli/src/build/collect.ts'
import {
  assertDependencyDeclarations,
  collectDependencyBuildPlan,
  createDependencyDeclarations,
} from '../../packages/plugin-cli/src/build/dependencies.ts'
import {
  createPluginSourcePathMapper,
  normalizePath,
  toBootPath,
  toDependencyPath,
} from '../../packages/plugin-cli/src/build/paths.ts'
import { createReactCompilerPlugin } from '../../packages/plugin-cli/src/build/react-compiler-plugin.ts'
import { buildResourceBundleItems, toResources } from '../../packages/plugin-cli/src/build/resource-bundles.ts'
import {
  buildResourceComponents,
  type BuildResourceEntry,
  buildSourceModuleResources,
} from '../../packages/plugin-cli/src/build/resources.ts'
import { createLiteWikiBuildPlugin } from '../../packages/plugin-cli/src/build/rolldown-plugin.ts'
import { loadApplicationContent } from './application-content.ts'
import { createLiteWikiBuildReport, type LiteWikiBuildReport } from './build-report.ts'
import { assertNoDuplicateVirtualPaths, assertRuntimeResourceReferences } from './checks.ts'
import { type ApplicationPluginReference, firstPartyPluginReferences } from './first-party-plugin-catalog.ts'
import { buildHtml } from './html.ts'
import { assertPerformanceBudget, checkPerformanceBudget, defaultPerformanceBudget } from './performance-budget.ts'
import { resolveBuildPluginDefinitions } from './plugin-build-definition.ts'

const resourceTypes = new Map<string, string>([
  ['.json', 'application/json'],
  ['.css', 'text/css'],
  ['.txt', 'text/plain']
])

export type LiteWikiBuildResult = {
  durationMs: number
  performanceBudgetViolations: ReturnType<typeof checkPerformanceBudget>
  report: LiteWikiBuildReport
  reportFile: string
  resourceCount: number
  outputFile: string
}

export type LiteWikiBuildOptions = {
  outputFileName?: string
  pluginDefinitions?: readonly Plugin[]
  pluginReferences?: readonly ApplicationPluginReference[]
  rootDir?: string
  sourcePlugins?: readonly string[]
}

const appIgnoredDirectories = new Set([
  '.git',
  '.idea',
  'content',
  'dist',
  'docs',
  'node_modules',
  'scripts',
  'tmp',
  'var'
])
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

export async function buildLiteWiki(options?: LiteWikiBuildOptions): Promise<LiteWikiBuildResult> {
  const rootDir = options?.rootDir ?? process.cwd()
  const outputFileName = normalizeOutputFileName(options?.outputFileName)
  const pluginReferences = options?.pluginReferences ?? firstPartyPluginReferences
  const pluginDefinitions = options?.pluginDefinitions ?? pluginReferences.map(({ definition }) => definition)
  const sourcePluginIds = new Set(options?.sourcePlugins ?? [])
  const selectedPluginIds = new Set(pluginDefinitions.map((plugin) => plugin.id))
  for (const pluginId of sourcePluginIds) {
    if (!selectedPluginIds.has(pluginId)) throw new Error(`源码模式指定了未选择的插件：${pluginId}`)
  }
  const sourceRootDir = rootDir
  const coreSourceDirectory = 'packages/core/src'
  const coreSourceDir = path.join(rootDir, 'packages', 'core', 'src')
  const buildPluginDefinitions = resolveBuildPluginDefinitions(pluginReferences, rootDir)
  const sourcePathMapper = createPluginSourcePathMapper(buildPluginDefinitions, {
    entryMappings: [{ sourcePath: `${coreSourceDirectory}/main.ts`, targetPath: systemMainPath }],
    preserveExtensionsForPluginIds: sourcePluginIds,
    systemMappings: [{ sourceDirectory: coreSourceDirectory, outputDirectory: '' }]
  })
  const runBuild = async (): Promise<LiteWikiBuildResult> => {
    const startedAt = performance.now()
    const bootFile = path.join(rootDir, 'packages', 'boot', 'src', 'index.ts')
    const compilerFile = path.join(coreSourceDir, 'compiler.ts')
    const workerModuleEntries = createWorkerModuleEntries(buildPluginDefinitions, rootDir)
    const workerSourcePaths = new Set(workerModuleEntries.map((entry) => path.resolve(entry.absolutePath)))
    const distDir = path.join(rootDir, 'dist')
    const outputFile = path.join(distDir, outputFileName)
    const reportFile = path.join(distDir, createBuildReportFileName(outputFileName))
    const selectedPluginSourceDirectories = new Set(
      buildPluginDefinitions.map((plugin) => normalizePath(plugin.sourceDirectory))
    )
    const selectedPluginIds = new Set(buildPluginDefinitions.map((plugin) => plugin.id))
    const includesWikiDomain = selectedPluginIds.has('@lite-wiki/wiki-domain')
    const moduleEntries = (
      await collectModuleEntries(sourceRootDir, {
        ...(sourcePluginIds.size > 0 ? { extensions: sourceModuleExtensions } : {}),
        ignoredDirectories: appIgnoredDirectories
      })
    ).filter(
      (entry) =>
        entry.absolutePath !== bootFile &&
        entry.absolutePath !== compilerFile &&
        !workerSourcePaths.has(path.resolve(entry.absolutePath)) &&
        isSelectedModuleEntry(entry.name, selectedPluginSourceDirectories, coreSourceDirectory)
    )
    const dependencyDeclarations = createDependencyDeclarations(buildPluginDefinitions, {
      '@lite-wiki/runtime': '0.1.0',
      i18next: '^26.4.3',
      sucrase: '^3.35.1'
    })
    await assertDependencyDeclarations(
      [...moduleEntries, { absolutePath: compilerFile, name: 'compiler' }, ...workerModuleEntries],
      rootDir,
      dependencyDeclarations
    )
    const jsxImportSourceByPlugin = Object.fromEntries(
      buildPluginDefinitions.filter((plugin) => plugin.dependencies?.react).map((plugin) => [plugin.id, 'react'])
    )
    const compilerRuntimeByPlugin = Object.fromEntries(
      buildPluginDefinitions
        .filter((plugin) => plugin.dependencies?.react)
        .map((plugin) => [plugin.id, 'react/compiler-runtime'])
    )
    const reactPluginDirectories = buildPluginDefinitions
      .filter((plugin) => plugin.dependencies?.react)
      .map((plugin) => normalizePath(plugin.sourceDirectory))
    const reactInstrumentation = selectedPluginIds.has('@lite-wiki/react-refresh-transform')
      ? instrumentReactRefresh
      : undefined
    const dependencyBuildPlan = await collectDependencyBuildPlan(moduleEntries, rootDir, {
      compilerRuntimeByPlugin,
      dependencyDeclarations,
      jsxImportSourceByPlugin
    })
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
      entries: [{ absolutePath: compilerFile, name: 'compiler' }],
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
      entries: compiledModuleEntries.filter((entry) => entry.absolutePath !== path.join(coreSourceDir, 'main.ts')),
      external: dependencyBuildPlan.specifiers,
      pathMapper: sourcePathMapper,
      plugins: [
        createReactCompilerPlugin(sourceRootDir, reactPluginDirectories, reactInstrumentation),
        createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, {
          externalSpecifiers: new Set(dependencyBuildPlan.specifiers)
        })
      ],
      rootDir
    })
    const coreMainArtifacts = await buildCodeArtifacts({
      distDir,
      entries: moduleEntries.filter((entry) => entry.absolutePath === path.join(coreSourceDir, 'main.ts')),
      external: dependencyBuildPlan.specifiers,
      format: 'es',
      pathMapper: sourcePathMapper,
      plugins: [
        createReactCompilerPlugin(sourceRootDir, reactPluginDirectories, reactInstrumentation),
        createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, {
          externalizeInternalModules: true,
          externalSpecifiers: new Set(dependencyBuildPlan.specifiers)
        })
      ],
      rootDir
    })
    const workerArtifacts =
      workerModuleEntries.length === 0
        ? []
        : await buildCodeArtifacts({
            distDir,
            entries: workerModuleEntries,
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
    const dependencyArtifacts = await buildCodeArtifacts({
      distDir,
      entries: dependencyBuildPlan.entries,
      external: [],
      pathMapper: toDependencyPath,
      plugins: [
        createLiteWikiBuildPlugin(sourceRootDir, toDependencyPath, {
          dependencyResourceIds: dependencyBuildPlan.imports,
          externalizeInternalModules: false
        })
      ],
      rootDir
    })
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
    const [resourceComponents, sourceResourceComponents, localComponents] = await Promise.all([
      buildResourceComponents(compiledResourceFiles, sourceRootDir, resourceTypes, {
        minify: true,
        pathMapper: sourcePathMapper
      }),
      buildResourceComponents(sourceResourceFiles, sourceRootDir, resourceTypes, {
        minify: false,
        pathMapper: sourcePathMapper,
        preserveSource: true
      }),
      includesWikiDomain ? loadApplicationContent(rootDir) : []
    ])
    const allApplicationResourceEntries = mergeResourcesByPath([
      ...toResourceEntries(moduleArtifacts.filter(hasRuntimeCode)),
      ...sourceModuleResources,
      ...toResourceEntries(coreMainArtifacts),
      ...toResourceEntries(runtimeCompilerArtifacts),
      ...toResourceEntries(workerArtifacts),
      ...resourceComponents,
      ...sourceResourceComponents,
      ...localComponents
    ]).toSorted((a, b) => a.path.localeCompare(b.path))
    const dependencyEntries = toResourceEntries(dependencyArtifacts).map((module) => {
      const moduleAlias = findDependencyAlias(module.path, dependencyBuildPlan.imports)
      return {
        ...module,
        ...(moduleAlias ? { moduleAlias } : {}),
        fields: {
          ...(module.fields ?? {}),
          resourceType: 'module'
        }
      }
    })
    const bundledEntries = [...allApplicationResourceEntries, ...dependencyEntries]
    const bundledRecords = toResources(bundledEntries)
    const resourceItems = buildResourceBundleItems(bundledEntries, {
      dependencyVersions: dependencyBuildPlan.versions,
      pluginDefinitions
    })
    assertNoDuplicateVirtualPaths([
      ...allApplicationResourceEntries.map((entry) => entry.path),
      ...dependencyEntries.map((module) => module.path)
    ])
    // 校验最终进入 Bundle 的资源，而不是尚未经过 Bundle 归属处理的中间条目。
    assertRuntimeResourceReferences(flattenStoreItems(resourceItems))
    await fs.mkdir(distDir, { recursive: true })
    const bootScript = extractBootScript(bootArtifacts)
    const html = buildHtml(resourceItems, bootScript, pluginDefinitions)
    const report = createLiteWikiBuildReport({
      bootScript,
      resourceItems,
      html
    })
    const performanceBudgetViolations = checkPerformanceBudget(report, defaultPerformanceBudget)
    assertPerformanceBudget(report, defaultPerformanceBudget)
    await Promise.all([
      fs.writeFile(outputFile, html, 'utf8'),
      fs.writeFile(
        reportFile,
        `${JSON.stringify(
          {
            ...report,
            performanceBudget: {
              limits: defaultPerformanceBudget,
              violations: performanceBudgetViolations
            }
          },
          null,
          2
        )}\n`,
        'utf8'
      )
    ])
    return {
      durationMs: performance.now() - startedAt,
      performanceBudgetViolations,
      report,
      reportFile,
      resourceCount: bundledRecords.length,
      outputFile
    }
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

function createWorkerModuleEntries(
  pluginDefinitions: readonly (Plugin & { sourceDirectory: string })[],
  rootDir: string
): { absolutePath: string; name: string }[] {
  const entries = new Map<string, { absolutePath: string; name: string }>()

  for (const plugin of pluginDefinitions) {
    const pluginSourceRoot = path.resolve(rootDir, plugin.sourceDirectory)
    const workerDefinitions: readonly PluginWorker[] = plugin.workers ?? []
    for (const worker of workerDefinitions) {
      for (const sourcePath of [worker.entry, ...(worker.bootstrap ?? [])]) {
        const absolutePath = path.resolve(pluginSourceRoot, sourcePath)
        const relativePath = path.relative(pluginSourceRoot, absolutePath)
        if (relativePath === '..' || relativePath.startsWith('..' + path.sep) || path.isAbsolute(relativePath)) {
          throw new Error('插件 Worker 源码必须位于插件 src 目录内：' + plugin.id + '/' + sourcePath)
        }
        const normalizedAbsolutePath = path.normalize(absolutePath)
        entries.set(normalizedAbsolutePath, {
          absolutePath: normalizedAbsolutePath,
          name: normalizePath(path.relative(rootDir, normalizedAbsolutePath)).replace(/\.[^.]+$/, '')
        })
      }
    }
  }

  return [...entries.values()]
}

function createBuildReportFileName(outputFileName: string): string {
  return `${outputFileName.slice(0, -path.extname(outputFileName).length)}.build-report.json`
}

function isSelectedModuleEntry(
  entryName: string,
  selectedPluginSourceDirectories: ReadonlySet<string>,
  coreSourceDirectory: string
): boolean {
  const normalizedName = normalizePath(entryName)
  if (isUnderSourceDirectory(normalizedName, coreSourceDirectory)) return true
  for (const directory of selectedPluginSourceDirectories) {
    if (normalizedName === directory || normalizedName.startsWith(`${directory}/`)) return true
  }
  return false
}

function isSourcePluginEntry(
  entry: { absolutePath: string; name: string },
  pluginDefinitions: readonly (Plugin & { sourceDirectory: string })[],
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

function isUnderSourceDirectory(filePath: string, sourceDirectory: string): boolean {
  return filePath === sourceDirectory || filePath.startsWith(`${sourceDirectory}/`)
}

function toResourceEntries(artifacts: BuiltCodeArtifact[]): BuildResourceEntry[] {
  return artifacts.map(({ fileName: _, ...component }) => component)
}

function findDependencyAlias(pathName: string, imports: Readonly<Record<string, string>>): string | null {
  return Object.entries(imports).find(([, modulePath]) => modulePath === pathName)?.[0] ?? null
}

function mergeResourcesByPath(entries: BuildResourceEntry[]): BuildResourceEntry[] {
  const resourcesByPath = new Map<string, BuildResourceEntry>()
  for (const entry of entries) resourcesByPath.set(entry.path, entry)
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
