// 插件 CLI 与应用构建共用的代码产物构建器。
import { build, type MinifyOptions, type Plugin, type RolldownLog } from 'rolldown'
import type { ModuleEntry } from './collect.ts'
import { parseVirtualDependencyId } from './dependencies.ts'
import { toSourcePath } from './paths.ts'
import type { BuildResourceEntry } from './resources.ts'

export type BuiltCodeArtifact = BuildResourceEntry & {
  fileName: string
}

const esmMinifyOptions: MinifyOptions = {
  compress: true,
  mangle: { reserved: [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ$_'] }
}

export function hasRuntimeCode(artifact: BuiltCodeArtifact): boolean {
  // rolldown 对无副作用的入口仍会产出 chunk，剥掉 sourceURL 注释后为空说明没有运行时代码。
  return artifact.data.replace(/\n?\/\/# sourceURL=.*\n?$/, '').trim() !== ''
}

export async function buildCodeArtifacts(options: {
  distDir: string
  entries: ModuleEntry[]
  external: string[]
  format?: 'es' | 'iife'
  minify?: boolean | 'dce-only' | MinifyOptions
  pathMapper?: (fileName: string) => string
  plugins: Plugin[]
  rootDir: string
}): Promise<BuiltCodeArtifact[]> {
  const {
    distDir,
    entries,
    external,
    format = 'es',
    minify = true,
    pathMapper = toSourcePath,
    plugins,
    rootDir
  } = options
  const outputMinify = format === 'es' && minify === true ? esmMinifyOptions : minify
  const artifacts: BuiltCodeArtifact[] = []
  for (const entry of entries) {
    const dependency = parseVirtualDependencyId(entry.absolutePath)?.specifier
    const refreshRuntime =
      dependency !== undefined &&
      /^(?:react(?:\/|$)|react-dom(?:\/|$)|react-refresh(?:\/|$)|scheduler$)/.test(dependency)
    const result = await build({
      input: { [entry.name]: entry.absolutePath },
      cwd: rootDir,
      external,
      write: false,
      platform: 'browser',
      resolve: {
        // Node 使用 CJS API，浏览器编译器统一使用对应 ESM 模块以便去重和裁剪。
        alias: {
          'sucrase/dist/index.js': 'sucrase/dist/esm/index.js',
          'sucrase/dist/parser/index.js': 'sucrase/dist/esm/parser/index.js',
        },
      },
      plugins,
      onLog(level, log, defaultHandler) {
        // 三方包的模块级指令（如 React 生态的 "use client"）在浏览器运行时无意义，相关告警只是噪音。
        if (level === 'warn' && isExternalModuleDirectiveWarning(log)) return
        defaultHandler(level, log)
      },
      transform: {
        // 可编辑 React 运行时需要刷新接口，其余依赖继续剔除开发分支。
        define: {
          'process.env.NODE_ENV': JSON.stringify(refreshRuntime ? 'development' : 'production'),
        }
      },
      output: {
        format,
        // 资源模块之间按导出名互相引用，ES 产物的导出名不能压缩。
        ...(format === 'es' ? { minifyInternalExports: false } : {}),
        dir: distDir,
        entryFileNames: '[name].js',
        minify: outputMinify,
        sourcemap: false,
        // 运行时按 ResourceId 单独加载模块，没有 chunk 图的概念，每个入口必须产出自包含单文件。
        codeSplitting: false,
        // 把 ResourceId 写进 sourceURL，DevTools 里能显示资源身份而不是匿名 blob。
        postFooter: (chunk) => `\n//# sourceURL=${pathMapper(chunk.fileName)}\n`
      }
    })

    for (const output of result.output ?? []) {
      if (output.type !== 'chunk') continue
      artifacts.push({
        fileName: output.fileName,
        path: pathMapper(output.fileName),
        type: 'application/javascript',
        data: output.code
      })
    }
  }
  return artifacts
}

function isExternalModuleDirectiveWarning(log: RolldownLog): boolean {
  return (
    log.code === 'MODULE_LEVEL_DIRECTIVE' &&
    typeof log.id === 'string' &&
    /(?:^|[\\/])node_modules(?:[\\/]|$)/.test(log.id)
  )
}
