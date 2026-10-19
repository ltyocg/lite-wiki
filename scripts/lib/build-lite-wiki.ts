import type { ResourceOrigin, ResourceRecord } from '@lite-wiki/core'
import type { ResourceBundle } from '@lite-wiki/core/build'
import {
  type ApplicationPluginDefinition,
  type ApplicationWorkerDefinition,
  resourceBundleSchemaVersion,
  systemMainPath,
} from '@lite-wiki/core/build'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  buildCodeArtifacts,
  type BuiltCodeArtifact,
  hasRuntimeCode,
} from '../../packages/plugin-cli/src/build/code-artifacts.ts'
import { collectModuleEntries, collectSourceFiles } from '../../packages/plugin-cli/src/build/collect.ts'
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
import { buildResourceComponents } from '../../packages/plugin-cli/src/build/resources.ts'
import { createLiteWikiBuildPlugin } from '../../packages/plugin-cli/src/build/rolldown-plugin.ts'
import type { BuildResourceEntry } from '../../packages/plugin-cli/src/build/types.ts'
import { loadApplicationContent } from './application-content.ts'
import { applicationManifestPath, createApplicationManifest } from './application-manifest.ts'
import { createLiteWikiBuildReport, type LiteWikiBuildReport } from './build-report.ts'
import { assertNoDuplicateVirtualPaths } from './checks.ts'
import { type ApplicationPluginReference, firstPartyPluginReferences } from './first-party-plugin-catalog.ts'
import { buildHtml } from './html.ts'
import { assertPerformanceBudget, checkPerformanceBudget, defaultPerformanceBudget } from './performance-budget.ts'
import { resolveBuildPluginDefinitions } from './plugin-build-definition.ts'

const resourceTypes = new Map<string, string>([
  ['.json', 'application/json'],
  ['.css', 'text/css'],
  ['.txt', 'text/plain'],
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
  pluginDefinitions?: readonly ApplicationPluginDefinition[]
  pluginReferences?: readonly ApplicationPluginReference[]
  rootDir?: string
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
  'var',
])
const appIgnoredResourceDirectories = new Set([
  '.git',
  '.idea',
  'dist',
  'docs',
  'node_modules',
  'scripts',
  'tmp',
  'var',
])

export async function buildLiteWiki(options?: LiteWikiBuildOptions): Promise<LiteWikiBuildResult> {
  const rootDir = options?.rootDir ?? process.cwd()
  const outputFileName = normalizeOutputFileName(options?.outputFileName)
  const pluginReferences = options?.pluginReferences ?? firstPartyPluginReferences
  const pluginDefinitions = options?.pluginDefinitions ?? pluginReferences.map(({ definition }) => definition)
  const sourceRootDir = rootDir
  const coreSourceDirectory = 'packages/core/src'
  const coreSourceDir = path.join(rootDir, 'packages', 'core', 'src')
  const buildPluginDefinitions = resolveBuildPluginDefinitions(pluginReferences, rootDir)
  const sourcePathMapper = createPluginSourcePathMapper(buildPluginDefinitions, {
    entryMappings: [{ sourcePath: `${coreSourceDirectory}/main.ts`, targetPath: systemMainPath }],
    systemMappings: [{ sourceDirectory: coreSourceDirectory, outputDirectory: '' }],
  })
  const runBuild = async (): Promise<LiteWikiBuildResult> => {
    const startedAt = performance.now()
    const bootFile = path.join(rootDir, 'packages', 'boot', 'src', 'index.ts')
    const runtimeCompilerFile = path.join(coreSourceDir, 'platform', 'runtime-compiler.ts')
    const workerModuleEntries = createWorkerModuleEntries(buildPluginDefinitions, rootDir)
    const workerSourcePaths = new Set(workerModuleEntries.map((entry) => path.resolve(entry.absolutePath)))
    const distDir = path.join(rootDir, 'dist')
    const outputFile = path.join(distDir, outputFileName)
    const reportFile = path.join(distDir, createBuildReportFileName(outputFileName))
    const selectedPluginSourceDirectories = new Set(
      buildPluginDefinitions.map((plugin) => normalizePath(plugin.sourceDirectory)),
    )
    const selectedPluginIds = new Set(buildPluginDefinitions.map((plugin) => plugin.id))
    const includesWikiDomain = selectedPluginIds.has('@lite-wiki/wiki-domain')
    const moduleEntries = (
      await collectModuleEntries(sourceRootDir, {
        ignoredDirectories: appIgnoredDirectories,
      })
    ).filter(
      (entry) =>
        entry.absolutePath !== bootFile &&
        entry.absolutePath !== runtimeCompilerFile &&
        !workerSourcePaths.has(path.resolve(entry.absolutePath)) &&
        isSelectedModuleEntry(entry.name, selectedPluginSourceDirectories, coreSourceDirectory),
    )
    const dependencyDeclarations = createDependencyDeclarations(buildPluginDefinitions, {
      '@lite-wiki/runtime': '0.1.0',
      i18next: '^26.4.3',
      sucrase: '^3.35.1',
    })
    await assertDependencyDeclarations(
      [
        ...moduleEntries,
        { absolutePath: runtimeCompilerFile, name: 'runtime-compiler' },
        ...workerModuleEntries,
      ],
      rootDir,
      dependencyDeclarations,
    )
    const jsxImportSourceByPlugin = Object.fromEntries(
      buildPluginDefinitions.filter((plugin) => plugin.dependencies?.react).map((plugin) => [plugin.id, 'react']),
    )
    const compilerRuntimeByPlugin = Object.fromEntries(
      buildPluginDefinitions
        .filter((plugin) => plugin.dependencies?.react)
        .map((plugin) => [plugin.id, 'react/compiler-runtime']),
    )
    const reactPluginDirectories = buildPluginDefinitions
      .filter((plugin) => plugin.dependencies?.react)
      .map((plugin) => normalizePath(plugin.sourceDirectory))
    const dependencyBuildPlan = await collectDependencyBuildPlan(moduleEntries, rootDir, {
      compilerRuntimeByPlugin,
      dependencyDeclarations,
      jsxImportSourceByPlugin,
    })
    const bootArtifacts = await buildCodeArtifacts({
      distDir,
      entries: [{ absolutePath: bootFile, name: 'index' }],
      external: [],
      pathMapper: toBootPath,
      plugins: [
        createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, {
          externalizeInternalModules: false,
        }),
      ],
      rootDir,
    })
    const runtimeCompilerArtifacts = await buildCodeArtifacts({
      distDir,
      entries: [{ absolutePath: runtimeCompilerFile, name: 'runtime-compiler' }],
      external: [],
      format: 'iife',
      pathMapper: sourcePathMapper,
      plugins: [
        createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, {
          externalizeInternalModules: false,
        }),
      ],
      rootDir,
    })
    const moduleArtifacts = await buildCodeArtifacts({
      distDir,
      entries: moduleEntries.filter((entry) => entry.absolutePath !== path.join(coreSourceDir, 'main.ts')),
      external: dependencyBuildPlan.specifiers,
      pathMapper: sourcePathMapper,
      plugins: [
        createReactCompilerPlugin(sourceRootDir, reactPluginDirectories),
        createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, {
          externalSpecifiers: new Set(dependencyBuildPlan.specifiers),
        }),
      ],
      rootDir,
    })
    const coreMainArtifacts = await buildCodeArtifacts({
      distDir,
      entries: moduleEntries.filter((entry) => entry.absolutePath === path.join(coreSourceDir, 'main.ts')),
      external: dependencyBuildPlan.specifiers,
      format: 'es',
      pathMapper: sourcePathMapper,
      plugins: [
        createReactCompilerPlugin(sourceRootDir, reactPluginDirectories),
        createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper, {
          externalizeInternalModules: true,
          externalSpecifiers: new Set(dependencyBuildPlan.specifiers),
        }),
      ],
      rootDir,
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
                externalizeInternalModules: false,
              }),
            ],
            rootDir,
          })
    const dependencyArtifacts = await buildCodeArtifacts({
      distDir,
      entries: dependencyBuildPlan.entries,
      external: [],
      pathMapper: toDependencyPath,
      plugins: [
        createLiteWikiBuildPlugin(sourceRootDir, toDependencyPath, {
          dependencyResourceIds: dependencyBuildPlan.imports,
          externalizeInternalModules: false,
        }),
      ],
      rootDir,
    })
    const [resourceComponents, localComponents] = await Promise.all([
      buildResourceComponents(
        (
          await collectSourceFiles(sourceRootDir, new Set(resourceTypes.keys()), {
            ignoredDirectories: appIgnoredResourceDirectories,
          })
        ).filter((absolutePath) =>
          isSelectedModuleEntry(
            normalizePath(path.relative(sourceRootDir, absolutePath)),
            selectedPluginSourceDirectories,
            coreSourceDirectory,
          ),
        ),
        sourceRootDir,
        resourceTypes,
        { minify: true, pathMapper: sourcePathMapper },
      ),
      includesWikiDomain ? loadApplicationContent(rootDir) : Promise.resolve([]),
    ])
    const allApplicationResourceEntries = mergeResourcesByPath([
      ...toResourceEntries(moduleArtifacts.filter(hasRuntimeCode)),
      ...toResourceEntries(coreMainArtifacts),
      ...toResourceEntries(runtimeCompilerArtifacts),
      ...toResourceEntries(workerArtifacts),
      ...resourceComponents,
      ...localComponents,
    ]).toSorted((a, b) => a.path.localeCompare(b.path))
    const applicationManifest = createApplicationManifest(allApplicationResourceEntries, pluginDefinitions)
    allApplicationResourceEntries.push({
      path: applicationManifestPath,
      text: JSON.stringify(applicationManifest),
      type: 'application/json',
    })
    const dependencyEntries = toResourceEntries(dependencyArtifacts)
    const resourceBundle: ResourceBundle = {
      records: [
        ...allApplicationResourceEntries.map((entry) =>
          toBundledResourceRecord(entry, 'bundled', getBuildResourceOrigin(entry.path, pluginDefinitions)),
        ),
        ...dependencyEntries.map((module) => {
          const moduleAlias = findDependencyAlias(module.path, dependencyBuildPlan.imports)
          return toBundledResourceRecord(
            module,
            'bundled',
            { kind: 'dependency', specifier: moduleAlias ?? module.path },
            {
              ...(moduleAlias ? { moduleAlias } : {}),
              resourceType: 'module',
            },
          )
        }),
      ],
      schemaVersion: resourceBundleSchemaVersion,
    }
    assertNoDuplicateVirtualPaths([
      ...allApplicationResourceEntries.map((entry) => entry.path),
      ...dependencyEntries.map((module) => module.path),
    ])
    await fs.mkdir(distDir, { recursive: true })
    const bootScript = extractBootScript(bootArtifacts)
    const html = buildHtml(resourceBundle, bootScript)
    const report = createLiteWikiBuildReport({
      bootScript,
      resourceBundle,
      html,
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
              violations: performanceBudgetViolations,
            },
          },
          null,
          2,
        )}\n`,
        'utf8',
      ),
    ])
    return {
      durationMs: performance.now() - startedAt,
      performanceBudgetViolations,
      report,
      reportFile,
      resourceCount: resourceBundle.records.length,
      outputFile,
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
  pluginDefinitions: readonly (ApplicationPluginDefinition & { sourceDirectory: string })[],
  rootDir: string,
): { absolutePath: string; name: string }[] {
  const entries = new Map<string, { absolutePath: string; name: string }>()

  for (const plugin of pluginDefinitions) {
    const pluginSourceRoot = path.resolve(rootDir, plugin.sourceDirectory)
    const workerDefinitions: readonly ApplicationWorkerDefinition[] = plugin.workers ?? []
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
          name: normalizePath(path.relative(rootDir, normalizedAbsolutePath)).replace(/\.[^.]+$/, ''),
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
  coreSourceDirectory: string,
): boolean {
  const normalizedName = normalizePath(entryName)
  if (isUnderSourceDirectory(normalizedName, coreSourceDirectory)) return true
  const pluginSourceDirectory = [...selectedPluginSourceDirectories].find(
    (directory) => normalizedName === directory || normalizedName.startsWith(`${directory}/`),
  )
  return Boolean(pluginSourceDirectory)
}

function isUnderSourceDirectory(filePath: string, sourceDirectory: string): boolean {
  return filePath === sourceDirectory || filePath.startsWith(`${sourceDirectory}/`)
}

function toResourceEntries(artifacts: BuiltCodeArtifact[]): BuildResourceEntry[] {
  return artifacts.map(({ fileName: _, ...component }) => component)
}

function toBundledResourceRecord(
  entry: BuildResourceEntry,
  layer: 'bundled' | 'document',
  origin: ResourceOrigin,
  extraFields: Record<string, unknown> = {},
): ResourceRecord {
  return {
    id: entry.path,
    content: { kind: 'text', mimeType: entry.type, text: entry.text },
    fields: { ...(entry.fields ?? {}), ...extraFields },
    origin: layer === 'document' ? { kind: 'user' } : origin,
    layer,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  }
}

function getBuildResourceOrigin(
  resourceId: string,
  pluginDefinitions: readonly ApplicationPluginDefinition[],
): ResourceOrigin {
  if (resourceId.startsWith('$:/core/')) return { kind: 'core', id: '@lite-wiki/core' }

  const plugin = pluginDefinitions.find((candidate) => resourceId.startsWith(`$:/plugins/${candidate.id}/`))
  if (plugin) return { kind: 'plugin', id: plugin.id, version: plugin.version }

  return { kind: 'bundled', id: 'build' }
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
  return bootArtifact.text.trim()
}
