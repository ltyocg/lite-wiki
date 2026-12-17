// 插件 CLI 与应用构建共用的代码产物构建器。
import { precompiledModuleMimeType } from '@lite-wiki/runtime'
import os from 'node:os'
import { build, type MinifyOptions, type Plugin, type RolldownLog } from 'rolldown'
import type { ModuleEntry } from './collect.ts'
import type { DependencyBuildPlan } from './dependencies.ts'
import { toDependencyPath, toSourcePath } from './paths.ts'
import { type BuildResourceEntry, precompileModule } from './resources.ts'
import { createLiteWikiBuildPlugin } from './rolldown-plugin.ts'

export type BuiltCodeArtifact = BuildResourceEntry & {
  fileName: string
}

export function hasRuntimeCode(artifact: BuiltCodeArtifact): boolean {
  // rolldown 对无副作用的入口仍会产出 chunk，剥掉 sourceURL 注释后为空说明没有运行时代码。
  return artifact.data.replace(/\n?\/\/# sourceURL=.*\n?$/, '').trim() !== ''
}

export async function buildDependencyArtifacts(
  plan: DependencyBuildPlan,
  rootDir: string,
  distDir: string
): Promise<BuiltCodeArtifact[]> {
  const aliases = new Map(Object.entries(plan.imports).map(([specifier, id]) => [id, specifier]))
  const artifacts = await buildCodeArtifacts({
    distDir,
    entries: plan.entries,
    external: [],
    pathMapper: toDependencyPath,
    plugins: [
      createLiteWikiBuildPlugin(rootDir, toDependencyPath, {
        dependencyResourceIds: plan.imports,
        dependencyResolutions: plan.resolutions,
        externalizeInternalModules: false
      })
    ],
    rootDir,
    shareDependencyChunks: true
  })
  return artifacts.map((artifact) => ({
    ...artifact,
    moduleAlias: aliases.get(artifact.path),
    fields: { resourceType: 'module' }
  }))
}

export async function buildCodeArtifacts(options: {
  distDir: string
  entries: ModuleEntry[]
  external: string[]
  format?: 'runtime' | 'es' | 'iife'
  minify?: boolean | 'dce-only' | MinifyOptions
  pathMapper?: (fileName: string) => string
  plugins: Plugin[]
  rootDir: string
  shareDependencyChunks?: boolean
}): Promise<BuiltCodeArtifact[]> {
  const {
    distDir,
    entries,
    external,
    format: target = 'runtime',
    minify = true,
    pathMapper = toSourcePath,
    plugins,
    rootDir,
    shareDependencyChunks = false
  } = options
  const format = target === 'runtime' ? 'es' : target
  // 先由构建插件完成资源寻址，再转换为 Loader 函数体，最后交给 Rolldown 压缩、分配块哈希。
  const compile: Plugin = {
    name: 'lite-wiki-precompile',
    renderChunk(code, chunk) {
      return precompileModule(code, pathMapper(chunk.fileName))
    }
  }
  const batches = shareDependencyChunks && entries.length ? [entries] : entries.map((entry) => [entry])
  const buildBatch = async (batch: ModuleEntry[]): Promise<BuiltCodeArtifact[]> => {
    const result = await build({
      input: Object.fromEntries(batch.map(({ name, absolutePath }) => [name, absolutePath])),
      cwd: rootDir,
      external,
      write: false,
      platform: 'browser',
      resolve: {
        // Node 使用 CJS API，浏览器编译器统一使用对应 ESM 模块以便去重和裁剪。
        alias: {
          'sucrase/dist/index.js': 'sucrase/dist/esm/index.js',
          'sucrase/dist/parser/index.js': 'sucrase/dist/esm/parser/index.js'
        }
      },
      plugins: target === 'runtime' ? [...plugins, compile] : plugins,
      onLog(level, log, defaultHandler) {
        // 三方包的模块级指令（如 React 生态的 "use client"）在浏览器运行时无意义，相关告警只是噪音。
        if (level === 'warn' && isExternalModuleDirectiveWarning(log)) return
        defaultHandler(level, log)
      },
      transform: {
        define: {
          'process.env.NODE_ENV': JSON.stringify('production')
        }
      },
      output: {
        format,
        // 资源模块之间按导出名互相引用，ES 产物的导出名不能压缩。
        ...(format === 'es' ? { minifyInternalExports: false } : {}),
        dir: distDir,
        entryFileNames: '[name].js',
        minify,
        sourcemap: false,
        // 只允许共享依赖内部形成分块图，不把不同应用层或插件的实现合并进一个块。
        codeSplitting: shareDependencyChunks,
        ...(shareDependencyChunks ? { chunkFileNames: '_chunks/[hash:16].js', hashCharacters: 'hex' as const } : {}),
        // 把 ResourceId 写进 sourceURL，DevTools 里能显示资源身份而不是匿名 blob。
        postFooter: (chunk) => `\n//# sourceURL=${pathMapper(chunk.fileName)}\n`
      }
    })

    const batchArtifacts: BuiltCodeArtifact[] = []
    for (const output of result.output ?? []) {
      if (output.type !== 'chunk') continue
      batchArtifacts.push({
        fileName: output.fileName,
        path: pathMapper(output.fileName),
        type: target === 'runtime' ? precompiledModuleMimeType : 'application/javascript',
        data: output.code
      })
    }
    return batchArtifacts
  }

  const concurrency = Math.max(1, Math.min(4, os.availableParallelism?.() ?? 4, batches.length))
  const results: BuiltCodeArtifact[][] = Array.from({ length: batches.length })
  let nextIndex = 0
  const runWorker = async () => {
    while (nextIndex < batches.length) {
      const currentIndex = nextIndex
      nextIndex += 1
      results[currentIndex] = await buildBatch(batches[currentIndex]!)
    }
  }
  await Promise.all(Array.from({ length: concurrency }, runWorker))
  return results.flat()
}

function isExternalModuleDirectiveWarning(log: RolldownLog): boolean {
  return (
    log.code === 'MODULE_LEVEL_DIRECTIVE' &&
    typeof log.id === 'string' &&
    /(?:^|[\\/])node_modules(?:[\\/]|$)/.test(log.id)
  )
}
