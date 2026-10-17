import type { ResourceOrigin, ResourceRecord } from '@lite-wiki/core'
import type { ResourceSeedPackage } from '@lite-wiki/core/build'
import { type ApplicationPluginDefinition, resourceSeedSchemaVersion, systemMainPath } from '@lite-wiki/core/build'
import fs from 'node:fs/promises'
import path from 'node:path'
import { loadApplicationContent } from './application-content.ts'
import { applicationManifestPath, createApplicationManifest } from './application-manifest.ts'
import { createLiteWikiBuildReport, type LiteWikiBuildReport } from './build-report.ts'
import { assertNoDuplicateVirtualPaths } from './checks.ts'
import { buildCodeArtifacts, type BuiltCodeArtifact } from './code-artifacts.ts'
import { collectModuleEntries, collectSourceFiles } from './collect.ts'
import {
  assertDependencyDeclarations,
  collectDependencyBuildPlan,
  createDependencyDeclarations,
} from './dependencies.ts'
import { type ApplicationPluginReference, firstPartyPluginReferences } from './first-party-plugin-catalog.ts'
import { buildHtml } from './html.ts'
import { createPluginSourcePathMapper, normalizePath, toBootPath, toDependencyPath } from './paths.ts'
import { assertPerformanceBudget, checkPerformanceBudget, defaultPerformanceBudget } from './performance-budget.ts'
import { resolveBuildPluginDefinitions } from './plugin-build-definition.ts'
import { createReactCompilerPlugin } from './react-compiler-plugin.ts'
import { buildResourceComponents } from './resources.ts'
import { createLiteWikiBuildPlugin } from './rolldown-plugin.ts'
import type { BuildResourceEntry } from './types.ts'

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
    const siteConfigFile = path.join(coreSourceDir, 'config', 'site.json')
    const bootFile = path.join(rootDir, 'packages', 'boot', 'src', 'index.ts')
    const previewDefinition = buildPluginDefinitions.find((plugin) => plugin.id === '@lite-wiki/preview')
    const previewWorkerFile = previewDefinition
      ? path.join(sourceRootDir, previewDefinition.sourceDirectory, 'preview-worker.ts')
      : ''
    const previewCompilerVendorFile = previewDefinition
      ? path.join(sourceRootDir, previewDefinition.sourceDirectory, 'preview-compiler-vendor.ts')
      : ''
    const previewWorkerName = previewWorkerFile
      ? normalizePath(path.relative(sourceRootDir, previewWorkerFile)).replace(/\.tsx?$/, '')
      : ''
    const previewCompilerVendorName = previewCompilerVendorFile
      ? normalizePath(path.relative(sourceRootDir, previewCompilerVendorFile)).replace(/\.tsx?$/, '')
      : ''
    const distDir = path.join(rootDir, 'dist')
    const outputFile = path.join(distDir, outputFileName)
    const reportFile = path.join(distDir, createBuildReportFileName(outputFileName))
    const selectedPluginSourceDirectories = new Set(
      buildPluginDefinitions.map((plugin) => normalizePath(plugin.sourceDirectory)),
    )
    const selectedPluginIds = new Set(buildPluginDefinitions.map((plugin) => plugin.id))
    const includesPreview = selectedPluginIds.has('@lite-wiki/preview')
    const includesWikiDomain = selectedPluginIds.has('@lite-wiki/wiki-domain')
    const moduleEntries = (
      await collectModuleEntries(sourceRootDir, {
        ignoredDirectories: appIgnoredDirectories,
      })
    ).filter(
      (entry) =>
        entry.absolutePath !== bootFile &&
        entry.absolutePath !== previewWorkerFile &&
        entry.absolutePath !== previewCompilerVendorFile &&
        isSelectedModuleEntry(entry.name, selectedPluginSourceDirectories, coreSourceDirectory),
    )
    const dependencyDeclarations = createDependencyDeclarations(buildPluginDefinitions, {
      '@lite-wiki/runtime-bridge': '0.1.0',
      i18next: '^26.4.3',
    })
    await assertDependencyDeclarations(
      [
        ...moduleEntries,
        ...(includesPreview
          ? [
              { absolutePath: previewWorkerFile, name: previewWorkerName },
              { absolutePath: previewCompilerVendorFile, name: previewCompilerVendorName },
            ]
          : []),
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
    const moduleArtifacts = await buildCodeArtifacts({
      distDir,
      entries: moduleEntries,
      external: dependencyBuildPlan.specifiers,
      pathMapper: sourcePathMapper,
      plugins: [
        createReactCompilerPlugin(sourceRootDir, reactPluginDirectories),
        createLiteWikiBuildPlugin(sourceRootDir, sourcePathMapper),
      ],
      rootDir,
    })
    const previewWorkerArtifacts = includesPreview
      ? await buildCodeArtifacts({
          distDir,
          entries: [{ absolutePath: previewWorkerFile, name: previewWorkerName }],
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
      : []
    const previewCompilerVendorArtifacts = includesPreview
      ? await buildCodeArtifacts({
          distDir,
          entries: [{ absolutePath: previewCompilerVendorFile, name: previewCompilerVendorName }],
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
      : []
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
      ...toResourceEntries(moduleArtifacts),
      ...toResourceEntries(previewWorkerArtifacts),
      ...toResourceEntries(previewCompilerVendorArtifacts),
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
    const resourceSeed: ResourceSeedPackage = {
      records: [
        ...allApplicationResourceEntries.map((entry) =>
          toSeedResourceRecord(entry, 'seed', getBuildResourceOrigin(entry.path, pluginDefinitions)),
        ),
        ...dependencyEntries.map((module) => {
          const moduleAlias = findDependencyAlias(module.path, dependencyBuildPlan.imports)
          return toSeedResourceRecord(
            module,
            'seed',
            { kind: 'dependency', specifier: moduleAlias ?? module.path },
            {
              ...(moduleAlias ? { moduleAlias } : {}),
              resourceType: 'module',
            },
          )
        }),
      ],
      schemaVersion: resourceSeedSchemaVersion,
    }
    assertNoDuplicateVirtualPaths([
      ...allApplicationResourceEntries.map((entry) => entry.path),
      ...dependencyEntries.map((module) => module.path),
    ])
    await fs.mkdir(distDir, { recursive: true })
    const bootScript = extractBootScript(bootArtifacts)
    const html = buildHtml(resourceSeed, bootScript, await readHtmlTitle(siteConfigFile))
    const report = createLiteWikiBuildReport({
      bootScript,
      resourceSeed,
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
      resourceCount: resourceSeed.records.length,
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

async function readHtmlTitle(siteConfigFile: string): Promise<string> {
  try {
    const siteConfig = JSON.parse(await fs.readFile(siteConfigFile, 'utf8')) as {
      title?: unknown
    }
    if (typeof siteConfig.title === 'string' && siteConfig.title.trim() !== '') return siteConfig.title
  } catch {
    // Fall back to the default title when site config is absent or invalid.
  }
  return 'LiteWiki MVP'
}

function toResourceEntries(artifacts: BuiltCodeArtifact[]): BuildResourceEntry[] {
  return artifacts.map(({ fileName: _, ...component }) => component)
}

function toSeedResourceRecord(
  entry: BuildResourceEntry,
  persistence: 'seed' | 'document',
  origin: ResourceOrigin,
  extraFields: Record<string, unknown> = {},
): ResourceRecord {
  return {
    id: entry.path,
    content: { kind: 'text', mimeType: entry.type, text: entry.text },
    fields: { ...(entry.fields ?? {}), ...extraFields },
    origin: persistence === 'document' ? { kind: 'user' } : origin,
    persistence,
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

  return { kind: 'seed', id: 'build' }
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
