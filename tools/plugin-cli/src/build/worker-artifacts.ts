import path from 'node:path'
import { buildCodeArtifacts } from './code-artifacts.ts'
import { collectModuleGraph, type GraphOptions, type ModuleEntry } from './collect.ts'
import { type BuildPluginDefinition, normalizePath } from './paths.ts'
import { createLiteWikiBuildPlugin } from './rolldown-plugin.ts'

/** 两个构建入口使用同一份边界：启动脚本先于 Loader 求值，私有模块和内容提供者由 Loader 加载。 */
export async function collectPluginTargets(
  plugins: readonly BuildPluginDefinition[],
  browserRoots: readonly string[],
  options: GraphOptions
) {
  const scripts = plugins.flatMap(({ workerSources }) => (workerSources ? [workerSources.entry] : []))
  const modules = plugins.flatMap(({ workerSources }) => workerSources?.modules ?? [])
  const providers = plugins.flatMap(({ contentModulesEntry }) => (contentModulesEntry ? [contentModulesEntry] : []))
  const excluded = (...files: string[]) => new Set([...(options.excludedFiles ?? []), ...files])
  const workerOptions = { ...options, packageIds: new Set<string>() }
  const [browserGraph, workerModuleGraph] = await Promise.all([
    collectModuleGraph(browserRoots, { ...options, excludedFiles: excluded(...scripts, ...modules) }),
    collectModuleGraph([...providers, ...modules], { ...workerOptions, excludedFiles: excluded(...scripts) }),
    collectModuleGraph(scripts, {
      ...workerOptions,
      standaloneWorker: true,
      excludedFiles: excluded(...providers, ...modules)
    })
  ])
  const toEntry = (absolutePath: string): ModuleEntry => ({
    absolutePath,
    name: normalizePath(path.relative(options.rootDirectory, absolutePath)).replace(/\.[^.]+$/, '')
  })
  // 内容提供者若也在浏览器图，只编译一次；源码模式可以另外保留浏览器的 .ts 版本。
  return {
    browserGraph,
    workerModuleGraph,
    providerSources: new Set(providers),
    scripts: scripts.map(toEntry),
    modules: [...providers, ...modules].map(toEntry)
  }
}

export async function buildPluginWorkerArtifacts(
  { scripts, modules }: Pick<Awaited<ReturnType<typeof collectPluginTargets>>, 'scripts' | 'modules'>,
  options: {
    rootDir: string
    distDir: string
    pathMapper: (fileName: string) => string
    specifiers: string[]
    externalOptions: NonNullable<Parameters<typeof createLiteWikiBuildPlugin>[2]>
  }
) {
  const { rootDir, distDir, pathMapper, specifiers, externalOptions } = options
  const [bootstraps, workerModules] = await Promise.all([
    buildCodeArtifacts({
      rootDir,
      distDir,
      pathMapper,
      entries: scripts,
      external: [],
      format: 'iife',
      plugins: [createLiteWikiBuildPlugin(rootDir, pathMapper, { externalizeInternalModules: false })]
    }),
    buildCodeArtifacts({
      rootDir,
      distDir,
      pathMapper,
      entries: modules,
      external: specifiers,
      format: 'es',
      plugins: [
        createLiteWikiBuildPlugin(rootDir, pathMapper, { ...externalOptions, externalizeInternalModules: false })
      ]
    })
  ])
  return [...bootstraps, ...workerModules]
}
