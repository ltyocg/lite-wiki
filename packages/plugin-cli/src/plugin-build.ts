import { createPluginResourcePath, type PluginManifest } from '@lite-wiki/core'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { buildCodeArtifacts, type BuiltCodeArtifact, hasRuntimeCode } from './build/code-artifacts.ts'
import { collectModuleGraph, collectSourceFiles } from './build/collect.ts'
import {
  assertDependencyDeclarations,
  classifyPackage,
  collectDependencyBuildPlan,
  createDependencyDeclarations,
  getThirdPartyDependencies
} from './build/dependencies.ts'
import { collectImplicitDependencyPlan, collectModuleBuildPlugins, loadPluginBuildHooks } from './build/hooks.ts'
import {
  type BuildPluginDefinition,
  createPluginSourcePathMapper,
  normalizePath,
  toDependencyPath
} from './build/paths.ts'
import { buildResourceBundleItems, collectPackageModuleAliases } from './build/resource-bundles.ts'
import { buildResourceComponents, type BuildResourceEntry, buildSourceModuleResources } from './build/resources.ts'
import { createLiteWikiBuildPlugin } from './build/rolldown-plugin.ts'
import {
  inspectPluginPackage,
  type LoadedPluginPackage,
  loadPluginPackage,
  projectPluginManifest,
  resolvePluginDirectory,
  resolvePluginProjectRoot
} from './plugin-package.ts'

const resourceTypes = new Map<string, string>([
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
  const buildDefinition = {
    ...createBuildDefinition(pluginPackage, projectRoot),
    ...projectPluginManifest(pluginPackage.manifest, options.source)
  }
  const packages = await collectPluginPackages(pluginPackage, projectRoot)
  const buildHooks = await loadPluginBuildHooks(packages)
  const workerFiles = pluginPackage.workerSources.flatMap((worker) => [worker.entry, ...(worker.bootstrap ?? [])])
  const workerEntries = workerFiles.map((file) => {
    const absolutePath = path.resolve(pluginPackage.sourceRoot, file)
    return { absolutePath, name: normalizePath(path.relative(projectRoot, absolutePath)).replace(/\.[^.]+$/, '') }
  })
  const workerRuntimeEntries = [
    ...pluginPackage.workerSources.flatMap((worker) =>
      (worker.modules ?? []).map((file) => {
        const absolutePath = path.resolve(pluginPackage.sourceRoot, file)
        return { absolutePath, name: normalizePath(path.relative(projectRoot, absolutePath)).replace(/\.[^.]+$/, '') }
      })
    ),
    ...pluginPackage.contentTypeSources.map(({ file }) => {
      const absolutePath = path.resolve(pluginPackage.sourceRoot, file)
      return { absolutePath, name: normalizePath(path.relative(projectRoot, absolutePath)).replace(/\.[^.]+$/, '') }
    })
  ]
  const workerPaths = new Set([...workerEntries, ...workerRuntimeEntries].map((entry) => entry.absolutePath))
  const sourceRootDirectory = projectRoot
  const moduleEntries = (
    await collectModuleGraph(
      [
        ...pluginPackage.browserEntries,
        ...workerEntries.map((entry) => entry.absolutePath),
        ...workerRuntimeEntries.map((entry) => entry.absolutePath)
      ],
      {
        rootDirectory: projectRoot,
        packageIds: new Set([pluginPackage.manifest.id]),
        excludedFiles: new Set(pluginPackage.buildEntry ? [pluginPackage.buildEntry] : [])
      }
    )
  ).filter((entry) => !workerPaths.has(entry.absolutePath))
  const dependencyDeclarations = createDependencyDeclarations([buildDefinition], {})
  const implicitPlan = collectImplicitDependencyPlan(buildHooks, [buildDefinition])
  await assertDependencyDeclarations(moduleEntries, projectRoot, dependencyDeclarations)
  // 只有 Build Hook 标记的插件才注入 JSX/Compiler 运行时，避免给无 React 插件塞进无关依赖。
  const dependencyBuildPlan = await collectDependencyBuildPlan(moduleEntries, projectRoot, {
    compilerRuntimeByPlugin: implicitPlan.compilerRuntimeByPlugin,
    dependencyDeclarations,
    jsxImportSourceByPlugin: implicitPlan.jsxImportSourceByPlugin
  })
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
  const workerArtifacts = workerEntries.length
    ? await buildCodeArtifacts({
        distDir: outputDirectory,
        entries: workerEntries,
        external: [],
        format: 'iife',
        rootDir: projectRoot,
        pathMapper: workerPathMapper,
        plugins: [createLiteWikiBuildPlugin(projectRoot, workerPathMapper, { externalizeInternalModules: false })]
      })
    : []
  const workerRuntimeArtifacts = workerRuntimeEntries.length
    ? await buildCodeArtifacts({
        distDir: outputDirectory,
        entries: workerRuntimeEntries,
        external: [],
        format: 'es',
        rootDir: projectRoot,
        pathMapper: workerPathMapper,
        plugins: [createLiteWikiBuildPlugin(projectRoot, workerPathMapper, { externalizeInternalModules: false })]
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
          createLiteWikiBuildPlugin(sourceRootDirectory, sourcePathMapper)
        ],
        rootDir: projectRoot
      })
  const dependencyArtifacts =
    dependencyBuildPlan.entries.length === 0
      ? []
      : await buildCodeArtifacts({
          distDir: outputDirectory,
          entries: dependencyBuildPlan.entries,
          external: [],
          pathMapper: toDependencyPath,
          plugins: [
            createLiteWikiBuildPlugin(sourceRootDirectory, toDependencyPath, {
              dependencyResourceIds: dependencyBuildPlan.imports,
              externalizeInternalModules: false
            })
          ],
          rootDir: projectRoot
        })
  const resourceFiles = await collectSourceFiles(pluginPackage.sourceRoot, new Set(resourceTypes.keys()))
  const resourceEntries = await buildResourceComponents(resourceFiles, sourceRootDirectory, resourceTypes, {
    minify: !options.source,
    preserveSource: options.source,
    pathMapper: sourcePathMapper
  })
  const dependencyEntries = dependencyArtifacts.map(({ fileName: _, ...entry }) => {
    const moduleAlias = findDependencyAlias(entry.path, dependencyBuildPlan.imports)
    return {
      ...entry,
      ...(moduleAlias ? { moduleAlias } : {}),
      fields: {
        ...entry.fields,
        resourceType: 'module'
      }
    }
  })
  // 过滤掉只剩 sourceURL 注释的空 chunk：无运行时代码的文件不进入 Resource Bundle。
  const artifacts = [
    ...(options.source ? sourceModuleResources : moduleArtifacts.filter(hasRuntimeCode)),
    ...dependencyEntries,
    ...workerArtifacts,
    ...workerRuntimeArtifacts,
    ...resourceEntries
  ]
  const resourceBundles = buildResourceBundleItems(artifacts, {
    dependencyVersions: dependencyBuildPlan.versions,
    pluginDefinitions: [buildDefinition],
    moduleAliases: await collectPackageModuleAliases(
      [pluginPackage.directory],
      projectRoot,
      sourcePathMapper,
      new Set(artifacts.map((entry) => entry.path))
    )
  })
  const manifest = createPluginBuildManifest(
    pluginPackage.manifest,
    buildDefinition.dependencies,
    artifacts,
    options.source
  )
  await writePluginArtifacts(outputDirectory, artifacts, manifest, pluginPackage.manifest.id)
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

function createBuildDefinition(pluginPackage: LoadedPluginPackage, projectRoot: string): BuildPluginDefinition {
  const plugin = pluginPackage.manifest
  return {
    ...plugin,
    dependencies: getThirdPartyDependencies(pluginPackage.packageJson.dependencies, projectRoot),
    sourceDirectory: pluginPackage.sourceDirectory,
    workerSources: pluginPackage.workerSources,
    contentTypeSources: pluginPackage.contentTypeSources,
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
    const resolver = createRequire(current.packageJsonPath)
    for (const name of Object.keys(current.packageJson.dependencies ?? {})) {
      if (classifyPackage(name, root) !== 'plugin') continue
      const entry = resolver.resolve(name)
      await visit(await loadPluginPackage(path.dirname(path.dirname(entry)), root))
    }
  }
  await visit(pkg)
  return [...packages.values()]
}

function createPluginBuildManifest(
  plugin: PluginManifest,
  dependencies: Readonly<Record<string, string>>,
  artifacts: readonly (BuiltCodeArtifact | BuildResourceEntry)[],
  sourceMode = false
): PluginBuildManifest {
  return {
    ...projectPluginManifest(plugin, sourceMode),
    ...(Object.keys(dependencies).length > 0 ? { dependencies } : {}),
    entry: createPluginResourcePath(plugin.id, sourceMode ? 'index.ts' : 'index.js'),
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
  await fs.mkdir(outputDirectory, { recursive: true })
  for (const artifact of artifacts) {
    const relativePath = toOutputPath(artifact.path, pluginId)
    const outputPath = path.join(outputDirectory, ...relativePath.split('/'))
    await fs.mkdir(path.dirname(outputPath), { recursive: true })
    await fs.writeFile(outputPath, artifact.data, 'utf8')
  }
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

function findDependencyAlias(pathName: string, imports: Readonly<Record<string, string>>): string | null {
  return Object.entries(imports).find(([, modulePath]) => modulePath === pathName)?.[0] ?? null
}
