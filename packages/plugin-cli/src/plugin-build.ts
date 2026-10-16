import { createPluginResourcePath } from '@lite-wiki/core'
import { type ApplicationAssetManifest, type ApplicationPluginDefinition } from '@lite-wiki/core/build'
import fs from 'node:fs/promises'
import path from 'node:path'
import { buildCodeArtifacts, type BuiltCodeArtifact } from './build/code-artifacts.ts'
import { collectSourceFiles } from './build/collect.ts'
import {
  assertDependencyDeclarations,
  collectDependencyBuildPlan,
  createDependencyDeclarations,
  getThirdPartyDependencies,
} from './build/dependencies.ts'
import { createPluginSourcePathMapper, normalizePath, toDependencyPath } from './build/paths.ts'
import { createReactCompilerPlugin } from './build/react-compiler-plugin.ts'
import { buildResourceComponents } from './build/resources.ts'
import { createLiteWikiBuildPlugin } from './build/rolldown-plugin.ts'
import type { LiteWikiResourceEntry, ModuleEntry } from './build/types.ts'
import {
  inspectPluginPackage,
  type LoadedPluginPackage,
  resolvePluginDirectory,
  resolvePluginProjectRoot,
} from './plugin-package.ts'

type BuildPluginDefinition = ApplicationPluginDefinition & {
  dependencies: Readonly<Record<string, string>>
  sourceDirectory: string
}

const resourceTypes = new Map<string, string>([
  ['.json', 'application/json'],
  ['.css', 'text/css'],
  ['.txt', 'text/plain'],
])

export type LiteWikiPluginBuildFile = {
  path: string
  type: string
}

export type LiteWikiPluginBuildManifest = {
  assets: readonly ApplicationAssetManifest[]
  dependencies?: Readonly<Record<string, string>>
  entry: string
  files: readonly LiteWikiPluginBuildFile[]
  id: string
  importMap?: { imports: Readonly<Record<string, string>> }
  requires?: readonly string[]
  schemaVersion: 1
  version: string
}

export type PluginBuildResult = {
  fileCount: number
  manifestFile: string
  outputDirectory: string
  pluginId: string
}

export async function buildPluginPackage(options: {
  outputDirectory?: string
  packageDirectory: string
  projectRoot?: string
}): Promise<PluginBuildResult> {
  const initialProjectRoot = options.projectRoot ?? process.cwd()
  const packageDirectory = resolvePluginDirectory(options.packageDirectory, initialProjectRoot)
  const projectRoot = await resolvePluginProjectRoot(packageDirectory, initialProjectRoot)
  const inspection = await inspectPluginPackage(packageDirectory, projectRoot)
  if (inspection.errors.length > 0 || !inspection.package) {
    throw new Error(`插件检查失败：\n${inspection.errors.map((error) => `- ${error}`).join('\n')}`)
  }

  const pluginPackage = inspection.package
  const outputDirectory = path.resolve(
    projectRoot,
    options.outputDirectory ?? path.join('dist', 'plugins', path.basename(pluginPackage.directory)),
  )
  const buildDefinition = createBuildDefinition(pluginPackage, projectRoot)
  const sourceRootDirectory = projectRoot
  const moduleEntries = await collectPluginModuleEntries(pluginPackage, sourceRootDirectory)
  const dependencyDeclarations = createDependencyDeclarations([buildDefinition], {})
  const hasReact = Boolean(buildDefinition.dependencies?.react)
  await assertDependencyDeclarations(moduleEntries, projectRoot, dependencyDeclarations)
  const dependencyBuildPlan = await collectDependencyBuildPlan(moduleEntries, projectRoot, {
    compilerRuntimeByPlugin: hasReact ? { [buildDefinition.id]: 'react/compiler-runtime' } : {},
    dependencyDeclarations,
    jsxImportSourceByPlugin: hasReact ? { [buildDefinition.id]: 'react' } : {},
  })
  const sourcePathMapper = createPluginSourcePathMapper([buildDefinition])
  const moduleArtifacts = await buildCodeArtifacts({
    chunkDirectory: '_chunks',
    distDir: outputDirectory,
    entries: moduleEntries,
    external: dependencyBuildPlan.specifiers,
    pathMapper: sourcePathMapper,
    plugins: [
      ...(hasReact ? [createReactCompilerPlugin(sourceRootDirectory, [buildDefinition.sourceDirectory])] : []),
      createLiteWikiBuildPlugin(sourceRootDirectory, sourcePathMapper),
    ],
    rootDir: projectRoot,
  })
  const dependencyArtifacts =
    dependencyBuildPlan.entries.length === 0
      ? []
      : await buildCodeArtifacts({
          chunkDirectory: 'vendor-chunks',
          distDir: outputDirectory,
          entries: dependencyBuildPlan.entries,
          external: [],
          pathMapper: toDependencyPath,
          plugins: [createLiteWikiBuildPlugin(sourceRootDirectory, toDependencyPath)],
          rootDir: projectRoot,
        })
  const resourceFiles = await collectSourceFiles(pluginPackage.sourceRoot, new Set(resourceTypes.keys()))
  const resourceEntries = await buildResourceComponents(resourceFiles, sourceRootDirectory, resourceTypes, {
    minify: true,
    pathMapper: sourcePathMapper,
  })
  const artifacts = [...moduleArtifacts, ...dependencyArtifacts, ...resourceEntries]
  const manifest = createPluginBuildManifest(
    pluginPackage.plugin,
    buildDefinition.dependencies,
    artifacts,
    dependencyBuildPlan.imports,
  )
  await writePluginArtifacts(outputDirectory, artifacts, manifest, pluginPackage.plugin.id)

  return {
    fileCount: artifacts.length,
    manifestFile: path.join(outputDirectory, 'manifest.json'),
    outputDirectory,
    pluginId: pluginPackage.plugin.id,
  }
}

function createBuildDefinition(pluginPackage: LoadedPluginPackage, projectRoot: string): BuildPluginDefinition {
  const plugin = pluginPackage.plugin as ApplicationPluginDefinition
  return {
    ...plugin,
    dependencies: getThirdPartyDependencies(pluginPackage.packageJson.dependencies, projectRoot),
    sourceDirectory: pluginPackage.sourceDirectory,
  }
}

async function collectPluginModuleEntries(
  pluginPackage: LoadedPluginPackage,
  packagesDirectory: string,
): Promise<ModuleEntry[]> {
  const sourceFiles = await collectSourceFiles(pluginPackage.sourceRoot, new Set(['.ts', '.tsx']))
  return sourceFiles.map((absolutePath) => ({
    absolutePath,
    name: normalizePath(path.relative(packagesDirectory, absolutePath)).replace(/\.tsx?$/, ''),
  }))
}

function createPluginBuildManifest(
  plugin: ApplicationPluginDefinition,
  dependencies: Readonly<Record<string, string>>,
  artifacts: readonly (BuiltCodeArtifact | LiteWikiResourceEntry)[],
  imports: Readonly<Record<string, string>>,
): LiteWikiPluginBuildManifest {
  return {
    assets: (plugin.assets ?? []).map((asset) => ({ ...asset, pluginId: plugin.id })),
    ...(Object.keys(dependencies).length > 0 ? { dependencies } : {}),
    entry: createPluginResourcePath(plugin.id, 'index.js'),
    files: artifacts.map(({ path: artifactPath, type }) => ({ path: artifactPath, type })),
    id: plugin.id,
    ...(Object.keys(imports).length > 0 ? { importMap: { imports } } : {}),
    ...(plugin.requires ? { requires: plugin.requires } : {}),
    schemaVersion: 1,
    version: plugin.version,
  }
}

async function writePluginArtifacts(
  outputDirectory: string,
  artifacts: readonly (BuiltCodeArtifact | LiteWikiResourceEntry)[],
  manifest: LiteWikiPluginBuildManifest,
  pluginId: string,
): Promise<void> {
  await fs.mkdir(outputDirectory, { recursive: true })
  for (const artifact of artifacts) {
    const relativePath = toOutputPath(artifact.path, pluginId)
    const outputPath = path.join(outputDirectory, ...relativePath.split('/'))
    await fs.mkdir(path.dirname(outputPath), { recursive: true })
    await fs.writeFile(outputPath, artifact.text, 'utf8')
  }
  await fs.writeFile(path.join(outputDirectory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
}

function toOutputPath(resourcePath: string, pluginId: string): string {
  const pluginPrefix = `lw://system/plugins/${pluginId}/`
  if (resourcePath.startsWith(pluginPrefix))
    return `system/plugins/${pluginId}/${resourcePath.slice(pluginPrefix.length)}`
  if (resourcePath.startsWith('lw://system/')) return `system/${resourcePath.slice('lw://system/'.length)}`
  if (resourcePath.startsWith('lw://vendor/')) return `vendor/${resourcePath.slice('lw://vendor/'.length)}`
  throw new Error(`插件构建产物使用了不支持的资源地址：${resourcePath}`)
}
