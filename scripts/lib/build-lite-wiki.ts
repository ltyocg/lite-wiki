import fs from 'node:fs/promises'
import path from 'node:path'
import {assertNoDuplicateVirtualPaths} from './checks.ts'
import {buildCodeArtifacts} from './code-artifacts.ts'
import {collectModuleEntries, collectResourceFiles} from './collect.ts'
import {collectDependencyBuildPlan} from './dependencies.ts'
import {buildHtml} from './html.ts'
import {toDependencyPath, toRuntimePath} from './paths.ts'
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

export async function buildLiteWiki(options?: {
  mode?: LiteWikiBuildMode
  rootDir?: string
}): Promise<LiteWikiBuildResult> {
  const startedAt = performance.now()
  const mode = options?.mode ?? 'production'
  const rootDir = options?.rootDir ?? process.cwd()
  const srcDir = path.join(rootDir, 'src')
  const siteConfigFile = path.join(srcDir, 'config', 'site.json')
  const bootFile = path.join(rootDir, 'boot', 'boot.ts')
  const runtimeModuleFile = path.join(rootDir, 'boot', 'runtime-module.ts')
  const distDir = path.join(rootDir, 'dist')
  const outputFile = path.join(distDir, 'lite-wiki.html')
  const minify = mode === 'production'
  const moduleEntries = await collectModuleEntries(srcDir)
  const dependencyBuildPlan = await collectDependencyBuildPlan(
    moduleEntries,
    rootDir,
    {
      additionalSpecifiers: ['react/compiler-runtime'],
      jsxImportSource: 'react',
    },
  )

  const {moduleComponents, bootScript} = await buildCodeArtifacts({
    bootFile,
    chunkDirectory: '_chunks',
    distDir,
    entries: moduleEntries,
    external: dependencyBuildPlan.specifiers,
    mode,
    plugins: [
      createReactCompilerPlugin(srcDir),
      createLiteWikiBuildPlugin(srcDir),
    ],
    rootDir,
  })
  const {moduleComponents: dependencyModules} = await buildCodeArtifacts({
    chunkDirectory: 'vendor-chunks',
    distDir,
    entries: dependencyBuildPlan.entries,
    external: [],
    mode,
    pathMapper: toDependencyPath,
    plugins: [createLiteWikiBuildPlugin(srcDir, toDependencyPath)],
    rootDir,
  })
  const {moduleComponents: runtimeModules} = await buildCodeArtifacts({
    chunkDirectory: 'chunks',
    distDir,
    entries: [{absolutePath: runtimeModuleFile, name: 'lite-wiki'}],
    external: [],
    mode,
    pathMapper: toRuntimePath,
    plugins: [createLiteWikiBuildPlugin(srcDir, toRuntimePath)],
    rootDir,
  })
  const resourceComponents = await buildResourceComponents(
    await collectResourceFiles(srcDir, resourceTypes),
    srcDir,
    resourceTypes,
    {minify},
  )
  const htmlTitle = await readHtmlTitle(siteConfigFile)

  if (!bootScript) {
    throw new Error('无法生成 boot 脚本。')
  }

  const components = [
    ...(moduleComponents as LiteWikiComponent[]),
    ...resourceComponents,
  ].sort((a, b) => a.path.localeCompare(b.path))
  const dependencyStore = {
    modules: [
      ...(runtimeModules as LiteWikiComponent[]),
      ...(dependencyModules as LiteWikiComponent[]),
    ],
    ...(Object.keys(dependencyBuildPlan.imports).length > 0
      ? {importMap: {imports: dependencyBuildPlan.imports}}
      : {}),
  }

  assertNoDuplicateVirtualPaths([
    ...components.map((component) => component.path),
    ...dependencyStore.modules.map((module) => module.path),
  ])

  await fs.mkdir(distDir, {recursive: true})
  await fs.writeFile(outputFile, buildHtml(components, dependencyStore, bootScript, htmlTitle), 'utf8')

  return {
    componentCount: components.length,
    durationMs: performance.now() - startedAt,
    outputFile,
  }
}

async function readHtmlTitle(siteConfigFile: string): Promise<string> {
  try {
    const siteConfig = JSON.parse(await fs.readFile(siteConfigFile, 'utf8')) as {
      title?: unknown
    }

    if (typeof siteConfig.title === 'string' && siteConfig.title.trim() !== '') {
      return siteConfig.title
    }
  } catch {
    // Fall back to the default title when site config is absent or invalid.
  }

  return 'LiteWiki MVP'
}

export function formatBuildError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? error.message
  }

  return String(error)
}
