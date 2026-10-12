import fs, {watch as watchFs} from 'node:fs/promises'
import path from 'node:path'
import {assertNoDuplicateVirtualPaths} from './checks.ts'
import {buildCodeArtifacts, type BuiltCodeArtifact} from './code-artifacts.ts'
import {collectModuleEntries, collectSourceFiles} from './collect.ts'
import {collectDependencyBuildPlan} from './dependencies.ts'
import {buildHtml} from './html.ts'
import {loadLocalComponents} from './local-store.ts'
import {toBootPath, toDependencyPath, toRuntimePath, toShadowCorePath, toSourcePath} from './paths.ts'
import {createReactCompilerPlugin} from './react-compiler-plugin.ts'
import {buildResourceComponents} from './resources.ts'
import {createLiteWikiBuildPlugin} from './rolldown-plugin.ts'
import type {LiteWikiComponent} from './types.ts'

const resourceTypes = new Map<string, string>([
  ['.json', 'application/json'],
  ['.css', 'text/css'],
  ['.txt', 'text/plain'],
])

export type LiteWikiBuildMode = 'development' | 'production'

export type LiteWikiBuildResult = {
  componentCount: number
  durationMs: number
  outputFile: string
}

export type LiteWikiBuildOptions = {
  mode?: LiteWikiBuildMode
  rootDir?: string
  watch?: boolean
  onRebuild?: (result: LiteWikiBuildResult) => void
  onError?: (error: unknown) => void
}

const appIgnoredDirectories = new Set(['boot', 'local', 'shadow', 'var', 'tmp'])
const watchedSourceDirs = ['src']
const watchDebounceMs = 100

export async function buildLiteWiki(options?: LiteWikiBuildOptions): Promise<LiteWikiBuildResult> {
  const mode = options?.mode ?? 'production'
  const rootDir = options?.rootDir ?? process.cwd()
  const runBuild = async (): Promise<LiteWikiBuildResult> => {
    const startedAt = performance.now()
    const srcDir = path.join(rootDir, 'src')
    const siteConfigFile = path.join(srcDir, 'config', 'site.json')
    const bootFile = path.join(srcDir, 'boot', 'index.ts')
    const runtimeModuleFile = path.join(srcDir, 'boot', 'runtime-module.ts')
    const previewWorkerFile = path.join(srcDir, 'core', 'preview-worker.ts')
    const shadowCoreDir = path.join(srcDir, 'shadow', 'core')
    const distDir = path.join(rootDir, 'dist')
    const outputFile = path.join(distDir, 'lite-wiki.html')
    const moduleEntries = (
      await collectModuleEntries(srcDir, {
        ignoredDirectories: appIgnoredDirectories,
      })
    ).filter((entry) => entry.absolutePath !== previewWorkerFile)
    const shadowModuleEntries = await collectOptionalModuleEntries(shadowCoreDir)
    const dependencyBuildPlan = await collectDependencyBuildPlan(moduleEntries, rootDir, {
      additionalSpecifiers: ['react/compiler-runtime'],
      jsxImportSource: 'react',
    })
    const bootArtifacts = await buildCodeArtifacts({
      chunkDirectory: '_chunks',
      distDir,
      entries: [{ absolutePath: bootFile, name: 'index' }],
      external: [],
      mode,
      pathMapper: toBootPath,
      plugins: [createLiteWikiBuildPlugin(srcDir, toSourcePath)],
      rootDir,
    })
    const moduleArtifacts = await buildCodeArtifacts({
      chunkDirectory: '_chunks',
      distDir,
      entries: moduleEntries,
      external: dependencyBuildPlan.specifiers,
      mode,
      pathMapper: toSourcePath,
      plugins: [createReactCompilerPlugin(srcDir), createLiteWikiBuildPlugin(srcDir, toSourcePath)],
      rootDir,
    })
    const previewWorkerArtifacts = await buildCodeArtifacts({
      chunkDirectory: 'worker-chunks',
      distDir,
      entries: [{ absolutePath: previewWorkerFile, name: 'core/preview-worker' }],
      external: [],
      format: 'iife',
      codeSplitting: false,
      mode,
      plugins: [createLiteWikiBuildPlugin(srcDir, toSourcePath)],
      rootDir,
    })
    const shadowArtifacts =
      shadowModuleEntries.length > 0
        ? await buildCodeArtifacts({
            chunkDirectory: '_shadow-chunks',
            distDir,
            entries: shadowModuleEntries,
            external: dependencyBuildPlan.specifiers,
            mode,
            pathMapper: toShadowCorePath,
            plugins: [
              createReactCompilerPlugin(shadowCoreDir),
              createLiteWikiBuildPlugin(shadowCoreDir, toShadowCorePath),
            ],
            rootDir,
          })
        : []
    const dependencyArtifacts = await buildCodeArtifacts({
      chunkDirectory: 'vendor-chunks',
      distDir,
      entries: dependencyBuildPlan.entries,
      external: [],
      mode,
      pathMapper: toDependencyPath,
      plugins: [createLiteWikiBuildPlugin(srcDir, toDependencyPath)],
      rootDir,
    })
    const runtimeArtifacts = await buildCodeArtifacts({
      chunkDirectory: 'chunks',
      distDir,
      entries: [{ absolutePath: runtimeModuleFile, name: 'lite-wiki' }],
      external: [],
      mode,
      pathMapper: toRuntimePath,
      plugins: [createLiteWikiBuildPlugin(srcDir, toRuntimePath)],
      rootDir,
    })
    const [resourceComponents, localComponents, shadowResources] = await Promise.all([
      buildResourceComponents(
        await collectSourceFiles(srcDir, new Set(resourceTypes.keys()), {
          ignoredDirectories: appIgnoredDirectories,
        }),
        srcDir,
        resourceTypes,
        { minify: mode === 'production' },
      ),
      loadLocalComponents(rootDir),
      buildOptionalShadowResources(shadowCoreDir, resourceTypes, mode),
    ])
    const components = mergeComponentsByPath([
      ...toLiteWikiComponents(moduleArtifacts),
      ...toLiteWikiComponents(previewWorkerArtifacts),
      ...toLiteWikiComponents(shadowArtifacts),
      ...resourceComponents,
      ...localComponents,
      ...shadowResources,
    ]).toSorted((a, b) => a.path.localeCompare(b.path))
    const dependencyStore = {
      modules: [...toLiteWikiComponents(runtimeArtifacts), ...toLiteWikiComponents(dependencyArtifacts)],
      ...(Object.keys(dependencyBuildPlan.imports).length > 0
        ? { importMap: { imports: dependencyBuildPlan.imports } }
        : {}),
    }
    assertNoDuplicateVirtualPaths([
      ...components.map((component) => component.path),
      ...dependencyStore.modules.map((module) => module.path),
    ])
    await fs.mkdir(distDir, { recursive: true })
    await fs.writeFile(
      outputFile,
      buildHtml(components, dependencyStore, extractBootScript(bootArtifacts), await readHtmlTitle(siteConfigFile)),
      'utf8',
    )
    return {
      componentCount: components.length,
      durationMs: performance.now() - startedAt,
      outputFile,
    }
  }
  const result = await runBuild()
  if (options?.watch) await startWatch(options, rootDir, runBuild)
  return result
}

async function startWatch(
  options: LiteWikiBuildOptions,
  rootDir: string,
  runBuild: () => Promise<LiteWikiBuildResult>,
): Promise<void> {
  let building = false
  let pending = false
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  const triggerRebuild = () => {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      void rebuild()
    }, watchDebounceMs)
  }
  const rebuild = async () => {
    if (building) {
      pending = true
      return
    }
    building = true
    try {
      const result = await runBuild()
      options.onRebuild?.(result)
    } catch (error) {
      options.onError?.(error)
    } finally {
      building = false
      if (pending) {
        pending = false
        void rebuild()
      }
    }
  }
  for (const dir of watchedSourceDirs) {
    const dirPath = path.join(rootDir, dir)
    if (!(await isExistingDirectory(dirPath))) continue
    const watcher = watchFs(dirPath, { recursive: true })
    void (async () => {
      for await (const _ of watcher) triggerRebuild()
    })()
  }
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

function toLiteWikiComponents(artifacts: BuiltCodeArtifact[]): LiteWikiComponent[] {
  return artifacts.map(({ fileName: _, ...component }) => component)
}

async function collectOptionalModuleEntries(directory: string) {
  if (!(await isExistingDirectory(directory))) return []
  return collectModuleEntries(directory)
}

async function buildOptionalShadowResources(
  directory: string,
  resourceTypes: ReadonlyMap<string, string>,
  mode: LiteWikiBuildMode,
): Promise<LiteWikiComponent[]> {
  if (!(await isExistingDirectory(directory))) return []

  return buildResourceComponents(
    await collectSourceFiles(directory, new Set(resourceTypes.keys())),
    directory,
    resourceTypes,
    {
      minify: mode === 'production',
      pathMapper: toShadowCorePath,
    },
  )
}

async function isExistingDirectory(directory: string): Promise<boolean> {
  return fs
    .stat(directory)
    .then((stat) => stat.isDirectory())
    .catch(() => false)
}

function mergeComponentsByPath(components: LiteWikiComponent[]): LiteWikiComponent[] {
  const mergedComponents = new Map<string, LiteWikiComponent>()
  for (const component of components) mergedComponents.set(component.path, component)
  return [...mergedComponents.values()]
}

function extractBootScript(artifacts: BuiltCodeArtifact[]): string {
  const bootArtifact = artifacts.find((artifact) => artifact.fileName === 'index.js')
  if (!bootArtifact) throw new Error('无法生成 boot 脚本。')
  const extraArtifacts = artifacts.filter((artifact) => artifact.fileName !== bootArtifact.fileName)
  if (extraArtifacts.length > 0)
    throw new Error(`boot 脚本不能依赖额外 chunk：${extraArtifacts.map((artifact) => artifact.fileName).join(', ')}`)
  return bootArtifact.text.trim()
}
