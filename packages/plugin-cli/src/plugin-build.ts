import { createPluginResourcePath, type Plugin, type PluginAsset } from '@lite-wiki/core'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildCodeArtifacts, type BuiltCodeArtifact, hasRuntimeCode } from './build/code-artifacts.ts'
import { collectModuleEntries, collectSourceFiles, sourceModuleExtensions } from './build/collect.ts'
import {
  assertDependencyDeclarations,
  classifyPackage,
  collectDependencyBuildPlan,
  createDependencyDeclarations,
  getThirdPartyDependencies,
} from './build/dependencies.ts'
import {
  type BuildPluginDefinition,
  createPluginSourcePathMapper,
  normalizePath,
  toDependencyPath,
} from './build/paths.ts'
import { createReactCompilerPlugin, type ReactCompilerInstrumentation } from './build/react-compiler-plugin.ts'
import { buildResourceBundleItems } from './build/resource-bundles.ts'
import { buildResourceComponents, type BuildResourceEntry, buildSourceModuleResources } from './build/resources.ts'
import { createLiteWikiBuildPlugin } from './build/rolldown-plugin.ts'
import {
  inspectPluginPackage,
  type LoadedPluginPackage,
  loadPluginPackage,
  resolvePluginDirectory,
  resolvePluginProjectRoot,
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

export type PluginBuildManifest = {
  assets: readonly (PluginAsset & { pluginId: string })[]
  dependencies?: Readonly<Record<string, string>>
  entry: string
  files: readonly PluginBuildFile[]
  id: string
  requires?: readonly string[]
  resourceBundles: string
  version: string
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
  const buildDefinition = createBuildDefinition(pluginPackage, projectRoot)
  const sourceRootDirectory = projectRoot
  const moduleEntries = await collectModuleEntries(
    pluginPackage.sourceRoot,
    options.source ? { extensions: sourceModuleExtensions } : undefined,
    sourceRootDirectory
  )
  const dependencyDeclarations = createDependencyDeclarations([buildDefinition], {})
  const hasReact = Boolean(buildDefinition.dependencies?.react)
  const instrument = hasReact && !options.source ? await loadReactRefreshTransform(pluginPackage) : undefined
  await assertDependencyDeclarations(moduleEntries, projectRoot, dependencyDeclarations)
  // 只有声明了 react 的插件才注入 JSX/Compiler 运行时，避免给无 React 插件塞进无关依赖。
  const dependencyBuildPlan = await collectDependencyBuildPlan(moduleEntries, projectRoot, {
    compilerRuntimeByPlugin: hasReact ? { [buildDefinition.id]: 'react/compiler-runtime' } : {},
    dependencyDeclarations,
    jsxImportSourceByPlugin: hasReact ? { [buildDefinition.id]: 'react' } : {}
  })
  const sourceMappings = await collectPluginSourceMappings(pluginPackage, projectRoot)
  const requirePackage = createRequire(pluginPackage.packageJsonPath)
  const coreSourceDirectory = normalizePath(
    path.relative(projectRoot, path.dirname(requirePackage.resolve('@lite-wiki/core'))),
  )
  const sourcePathMapper = createPluginSourcePathMapper(sourceMappings, {
    preserveExtensionsForPluginIds: options.source ? new Set([buildDefinition.id]) : undefined,
    systemMappings: [{ sourceDirectory: coreSourceDirectory, outputDirectory: '' }],
  })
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
          ...(hasReact
            ? [createReactCompilerPlugin(sourceRootDirectory, [buildDefinition.sourceDirectory], instrument)]
            : []),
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
        ...(entry.fields ?? {}),
        resourceType: 'module'
      }
    }
  })
  // 过滤掉只剩 sourceURL 注释的空 chunk：无运行时代码的文件不进入 Resource Bundle。
  const artifacts = [
    ...(options.source ? sourceModuleResources : moduleArtifacts.filter(hasRuntimeCode)),
    ...dependencyEntries,
    ...resourceEntries
  ]
  const resourceBundles = buildResourceBundleItems(artifacts, {
    dependencyVersions: dependencyBuildPlan.versions,
    pluginDefinitions: [buildDefinition]
  })
  const manifest = createPluginBuildManifest(
    pluginPackage.plugin,
    buildDefinition.dependencies,
    artifacts,
    options.source
  )
  await writePluginArtifacts(outputDirectory, artifacts, manifest, pluginPackage.plugin.id)
  const resourceBundleFile = path.join(outputDirectory, resourceBundleFileName)
  await fs.writeFile(resourceBundleFile, `${JSON.stringify(resourceBundles, null, 2)}\n`, 'utf8')

  return {
    fileCount: artifacts.length,
    manifestFile: path.join(outputDirectory, 'manifest.json'),
    outputDirectory,
    pluginId: pluginPackage.plugin.id,
    resourceBundleFile
  }
}

function createBuildDefinition(pluginPackage: LoadedPluginPackage, projectRoot: string): BuildPluginDefinition {
  const plugin = pluginPackage.plugin as Plugin
  return {
    ...plugin,
    dependencies: getThirdPartyDependencies(pluginPackage.packageJson.dependencies, projectRoot),
    sourceDirectory: pluginPackage.sourceDirectory
  }
}

async function loadReactRefreshTransform(
  pluginPackage: LoadedPluginPackage,
): Promise<ReactCompilerInstrumentation | undefined> {
  const pluginId = '@lite-wiki/react-refresh-transform'
  if (!pluginPackage.packageJson.dependencies?.[pluginId]) return undefined
  // 构建扩展来自待构建项目声明的插件，CLI 不反向依赖插件包。
  const requirePlugin = createRequire(pluginPackage.packageJsonPath)
  const module = await import(pathToFileURL(requirePlugin.resolve(`${pluginId}/transform`)).href)
  if (typeof module.instrumentReactRefresh !== 'function') {
    throw new Error(`Plugin ${pluginId} must export instrumentReactRefresh from /transform.`)
  }
  return module.instrumentReactRefresh as ReactCompilerInstrumentation
}

async function collectPluginSourceMappings(
  pluginPackage: LoadedPluginPackage,
  projectRoot: string,
): Promise<Array<Pick<BuildPluginDefinition, 'id' | 'sourceDirectory'>>> {
  const mappings = new Map<string, Pick<BuildPluginDefinition, 'id' | 'sourceDirectory'>>()
  const visit = async (current: LoadedPluginPackage) => {
    if (mappings.has(current.plugin.id)) return
    mappings.set(current.plugin.id, { id: current.plugin.id, sourceDirectory: current.sourceDirectory })
    const requirePackage = createRequire(current.packageJsonPath)
    for (const name of Object.keys(current.packageJson.dependencies ?? {})) {
      if (classifyPackage(name, projectRoot) !== 'plugin') continue
      const entry = requirePackage.resolve(name)
      const dependency = await loadPluginPackage(path.dirname(path.dirname(entry)), projectRoot)
      if (dependency.plugin.id !== name) throw new Error(`Plugin dependency identity mismatch: ${name}`)
      await visit(dependency)
    }
  }
  await visit(pluginPackage)
  return [...mappings.values()]
}

function createPluginBuildManifest(
  plugin: Plugin,
  dependencies: Readonly<Record<string, string>>,
  artifacts: readonly (BuiltCodeArtifact | BuildResourceEntry)[],
  sourceMode = false
): PluginBuildManifest {
  return {
    assets: (plugin.assets ?? []).map((asset) => ({ ...asset, pluginId: plugin.id })),
    ...(Object.keys(dependencies).length > 0 ? { dependencies } : {}),
    entry: createPluginResourcePath(plugin.id, sourceMode ? 'index.ts' : 'index.js'),
    files: artifacts.map(({ fields, path: artifactPath, type }) => ({
      ...(fields ? { fields } : {}),
      path: artifactPath,
      type
    })),
    id: plugin.id,
    ...(plugin.requires ? { requires: plugin.requires } : {}),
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
