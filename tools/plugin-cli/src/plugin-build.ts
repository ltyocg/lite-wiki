import { planPluginActivation, type PluginManifest } from '@lite-wiki/core'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import {
  buildCodeArtifacts,
  buildDependencyArtifacts,
  type BuiltCodeArtifact,
  hasRuntimeCode
} from './build/code-artifacts.ts'
import { collectModuleGraph, collectSourceFiles } from './build/collect.ts'
import {
  assertDependencyDeclarations,
  collectDependencyBuildPlan,
  createDependencyDeclarations,
  createDependencyResolver,
  findDependencyPackageJson,
  getThirdPartyDependencies
} from './build/dependencies.ts'
import {
  collectImplicitDependencyPlan,
  collectModuleBuildPlugins,
  loadPluginBuildHooks,
  validatePluginContentModules
} from './build/hooks.ts'
import {
  type BuildPluginDefinition,
  createPluginSourcePathMapper,
  createPluginWorkerEntries,
  normalizePath
} from './build/paths.ts'
import { buildResourceBundleItems, collectPackageModuleAliases } from './build/resource-bundles.ts'
import { buildResourceComponents, type BuildResourceEntry, buildSourceModuleResources } from './build/resources.ts'
import { createLiteWikiBuildPlugin } from './build/rolldown-plugin.ts'
import { createSourceTextCache } from './build/source-cache.ts'
import {
  inspectPluginPackage,
  type LoadedPluginPackage,
  loadPluginPackage,
  projectPluginManifest,
  resolvePluginDirectory,
  resolvePluginProjectRoot
} from './plugin-package.ts'

/** 插件源码资源的扩展名到 MIME 唯一权威清单；scripts 组装与插件构建共用。 */
export const resourceTypes = new Map<string, string>([
  ['.json', 'application/json'],
  ['.css', 'text/css'],
  ['.txt', 'text/plain']
])
const resourceBundleFileName = 'resource-bundles.json'

export type PluginBuildFile = {
  fields?: Readonly<Record<string, unknown>>
  path: string
  type: string
}

export type PluginBuildManifest = PluginManifest & {
  dependencies?: Readonly<Record<string, string>>
  files: readonly PluginBuildFile[]
  resourceBundles: string
}

export type PluginBuildResult = {
  fileCount: number
  manifestFile: string
  outputDirectory: string
  pluginId: string
  resourceBundleFile: string
}

export async function buildPluginPackage(options: {
  outputDirectory?: string
  packageDirectory: string
  projectRoot?: string
  source?: boolean
}): Promise<PluginBuildResult> {
  const initialProjectRoot = options.projectRoot ?? process.cwd()
  const packageDirectory = resolvePluginDirectory(options.packageDirectory, initialProjectRoot)
  const projectRoot = await resolvePluginProjectRoot(packageDirectory, initialProjectRoot)
  const inspection = await inspectPluginPackage(packageDirectory, projectRoot)
  if (inspection.errors.length > 0 || !inspection.package) {
    throw new Error(`Plugin check failed:\n${inspection.errors.map((error) => `- ${error}`).join('\n')}`)
  }

  const pluginPackage = inspection.package
  const outputDirectory = path.resolve(
    projectRoot,
    options.outputDirectory ?? path.join('dist', 'plugins', path.basename(pluginPackage.directory))
  )
  const manifest = projectPluginManifest(pluginPackage.manifest, options.source)
  const buildDefinition = {
    ...createBuildDefinition(pluginPackage),
    ...manifest
  }
  const packages = await collectPluginPackages(pluginPackage, projectRoot)
  planPluginActivation(packages.map(({ manifest }) => manifest))
  await validatePluginContentModules(packages)
  const buildHooks = await loadPluginBuildHooks(packages)
  const workerRuntimeEntries = createPluginWorkerEntries([buildDefinition], projectRoot)
  const sourceRootDirectory = projectRoot
  // 模块闭包收集、依赖声明校验和构建计划分析共用一次读盘与解析。
  const sourceCache = createSourceTextCache()
  const graphOptions = {
    rootDirectory: projectRoot,
    packageIds: new Set([pluginPackage.manifest.id]),
    excludedFiles: new Set(pluginPackage.buildEntry ? [pluginPackage.buildEntry] : []),
    sourceCache
  }
  const [moduleEntries, workerGraph] = await Promise.all([
    collectModuleGraph(pluginPackage.browserEntries, graphOptions),
    collectModuleGraph(
      workerRuntimeEntries.map(({ absolutePath }) => absolutePath),
      { ...graphOptions, packageIds: new Set() }
    )
  ])
  const dependencyDeclarations = createDependencyDeclarations([buildDefinition], {})
  const implicitPlan = collectImplicitDependencyPlan(buildHooks, [buildDefinition])
  const dependencyResolver = createDependencyResolver()
  await assertDependencyDeclarations(
    [...moduleEntries, ...workerGraph],
    projectRoot,
    dependencyDeclarations,
    sourceCache,
    dependencyResolver
  )
  // 只有 Build Hook 标记的插件才注入 JSX/Compiler 运行时，避免给无 React 插件塞进无关依赖。
  const dependencyBuildPlan = await collectDependencyBuildPlan([...moduleEntries, ...workerGraph], projectRoot, {
    compilerRuntimeByPlugin: implicitPlan.compilerRuntimeByPlugin,
    dependencyDeclarations,
    jsxImportSourceByPlugin: implicitPlan.jsxImportSourceByPlugin,
    resolver: dependencyResolver,
    sourceCache
  })
  manifest.dependencyRequirements = dependencyBuildPlan.requirementsByPlugin[manifest.id]
  const externalOptions = {
    externalSpecifiers: new Set(dependencyBuildPlan.specifiers),
    externalApplicationPackages: new Set(['@lite-wiki/core', ...packages.map(({ manifest }) => manifest.id)]),
    pluginSourceDirectories: [pluginPackage.sourceRoot]
  }
  const sourceMappings = packages.map((pkg) => ({ id: pkg.manifest.id, sourceDirectory: pkg.sourceDirectory }))
  const requirePackage = createRequire(pluginPackage.packageJsonPath)
  const coreSourceDirectory = normalizePath(
    path.relative(projectRoot, path.dirname(requirePackage.resolve('@lite-wiki/core')))
  )
  const sourcePathMapper = createPluginSourcePathMapper(sourceMappings, {
    preserveExtensionsForPluginIds: options.source ? new Set([buildDefinition.id]) : undefined,
    systemMappings: [{ sourceDirectory: coreSourceDirectory, outputDirectory: '' }]
  })
  const workerPathMapper = createPluginSourcePathMapper(sourceMappings, {
    systemMappings: [{ sourceDirectory: coreSourceDirectory, outputDirectory: '' }]
  })
  const workerRuntimeArtifacts = workerRuntimeEntries.length
    ? await buildCodeArtifacts({
        distDir: outputDirectory,
        entries: workerRuntimeEntries,
        external: dependencyBuildPlan.specifiers,
        format: 'es',
        rootDir: projectRoot,
        pathMapper: workerPathMapper,
        plugins: [
          createLiteWikiBuildPlugin(projectRoot, workerPathMapper, {
            ...externalOptions,
            externalizeInternalModules: false
          })
        ]
      })
    : []
  const sourceModuleResources = options.source
    ? await buildSourceModuleResources(moduleEntries, sourceRootDirectory, sourcePathMapper)
    : []
  const moduleArtifacts: BuiltCodeArtifact[] = options.source
    ? []
    : await buildCodeArtifacts({
        distDir: outputDirectory,
        entries: moduleEntries,
        external: dependencyBuildPlan.specifiers,
        pathMapper: sourcePathMapper,
        plugins: [
          ...collectModuleBuildPlugins(buildHooks, {
            srcDir: sourceRootDirectory,
            sourceDirectories: [buildDefinition.sourceDirectory]
          }),
          createLiteWikiBuildPlugin(sourceRootDirectory, sourcePathMapper, externalOptions)
        ],
        rootDir: projectRoot
      })
  const dependencyEntries = await buildDependencyArtifacts(dependencyBuildPlan, projectRoot, outputDirectory)
  const resourceFiles = existsSync(pluginPackage.sourceRoot)
    ? await collectSourceFiles(pluginPackage.sourceRoot, new Set(resourceTypes.keys()))
    : []
  const resourceEntries = await buildResourceComponents(resourceFiles, sourceRootDirectory, resourceTypes, {
    minify: !options.source,
    preserveSource: options.source,
    pathMapper: sourcePathMapper
  })
  // 过滤掉只剩 sourceURL 注释的空 chunk：无运行时代码的文件不进入 Resource Bundle。
  const artifacts = [
    ...(options.source ? sourceModuleResources : moduleArtifacts.filter(hasRuntimeCode)),
    ...dependencyEntries,
    ...workerRuntimeArtifacts,
    ...resourceEntries
  ]
  const resourceBundles = buildResourceBundleItems(artifacts, {
    dependencyVersions: dependencyBuildPlan.versions,
    plugins: [{ manifest, enabled: false }],
    moduleAliases: await collectPackageModuleAliases(
      [pluginPackage.directory],
      projectRoot,
      sourcePathMapper,
      new Set(artifacts.map((entry) => entry.path))
    )
  })
  const buildManifest = createPluginBuildManifest(manifest, buildDefinition.dependencies, artifacts)
  await writePluginArtifacts(outputDirectory, artifacts, buildManifest, manifest.id)
  const resourceBundleFile = path.join(outputDirectory, resourceBundleFileName)
  await fs.writeFile(resourceBundleFile, `${JSON.stringify(resourceBundles, null, 2)}\n`, 'utf8')

  return {
    fileCount: artifacts.length,
    manifestFile: path.join(outputDirectory, 'manifest.json'),
    outputDirectory,
    pluginId: pluginPackage.manifest.id,
    resourceBundleFile
  }
}

export function createBuildDefinition(pluginPackage: LoadedPluginPackage): BuildPluginDefinition {
  const plugin = pluginPackage.manifest
  return {
    ...plugin,
    dependencies: getThirdPartyDependencies(pluginPackage.packageJson.dependencies, pluginPackage.directory),
    sourceDirectory: pluginPackage.sourceDirectory,
    ...(pluginPackage.contentModulesEntry ? { contentModulesEntry: pluginPackage.contentModulesEntry } : {}),
    packageDirectory: pluginPackage.directory,
    browserEntries: pluginPackage.browserEntries,
    ...(pluginPackage.buildEntry ? { buildEntry: pluginPackage.buildEntry } : {}),
    ...(pluginPackage.htmlEntry ? { htmlEntry: pluginPackage.htmlEntry } : {})
  }
}

async function collectPluginPackages(pkg: LoadedPluginPackage, root: string): Promise<LoadedPluginPackage[]> {
  const packages = new Map<string, LoadedPluginPackage>()
  const visit = async (current: LoadedPluginPackage) => {
    if (packages.has(current.manifest.id)) return
    packages.set(current.manifest.id, current)
    for (const name of current.manifest.pluginDependencies) {
      const declaration = findDependencyPackageJson(name, current.directory)
      if (!declaration) throw new Error(`Plugin dependency package is missing: ${current.manifest.id} -> ${name}`)
      await visit(await loadPluginPackage(path.dirname(declaration), root))
    }
  }
  await visit(pkg)
  return [...packages.values()]
}

function createPluginBuildManifest(
  plugin: PluginManifest,
  dependencies: Readonly<Record<string, string>>,
  artifacts: readonly (BuiltCodeArtifact | BuildResourceEntry)[]
): PluginBuildManifest {
  return {
    ...plugin,
    ...(Object.keys(dependencies).length > 0 ? { dependencies } : {}),
    files: artifacts.map(({ fields, path: artifactPath, type }) => ({
      ...(fields ? { fields } : {}),
      path: artifactPath,
      type
    })),
    id: plugin.id,
    resourceBundles: resourceBundleFileName,
    version: plugin.version
  }
}

async function writePluginArtifacts(
  outputDirectory: string,
  artifacts: readonly (BuiltCodeArtifact | BuildResourceEntry)[],
  manifest: PluginBuildManifest,
  pluginId: string
): Promise<void> {
  await fs.rm(outputDirectory, { recursive: true, force: true })
  await fs.mkdir(outputDirectory, { recursive: true })
  await Promise.all(
    artifacts.map(async (artifact) => {
      const relativePath = toOutputPath(artifact.path, pluginId)
      const outputPath = path.join(outputDirectory, ...relativePath.split('/'))
      await fs.mkdir(path.dirname(outputPath), { recursive: true })
      await fs.writeFile(outputPath, artifact.data, 'utf8')
    })
  )
  await fs.writeFile(path.join(outputDirectory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
}

function toOutputPath(resourcePath: string, pluginId: string): string {
  const pluginPrefix = `$:/plugins/${pluginId}/`
  if (resourcePath.startsWith(pluginPrefix))
    return `system/plugins/${pluginId}/${resourcePath.slice(pluginPrefix.length)}`
  if (resourcePath.startsWith('$:/core/')) return `core/${resourcePath.slice('$:/core/'.length)}`
  if (resourcePath.startsWith('$:/dependencies/'))
    return `dependencies/${resourcePath.slice('$:/dependencies/'.length)}`
  throw new Error(`Plugin build artifact uses an unsupported resource path: ${resourcePath}`)
}
