// 插件 CLI 与应用构建共用的代码产物构建器。
import { build, type MinifyOptions, type Plugin, type RolldownLog } from 'rolldown'
import type { ModuleEntry } from './collect.ts'
import { toSourcePath } from './paths.ts'
import type { BuildResourceEntry } from './resources.ts'

export type BuiltCodeArtifact = BuildResourceEntry & {
  fileName: string
}

const esmMinifyOptions: MinifyOptions = {
  compress: true,
  mangle: { reserved: [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ$_'] },
}

export function hasRuntimeCode(artifact: BuiltCodeArtifact): boolean {
  return artifact.text.replace(/\n?\/\/# sourceURL=.*\n?$/, '').trim() !== ''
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
    rootDir,
  } = options
  const outputMinify = format === 'es' && minify === true ? esmMinifyOptions : minify
  const artifacts: BuiltCodeArtifact[] = []
  for (const entry of entries) {
    const result = await build({
      input: { [entry.name]: entry.absolutePath },
      cwd: rootDir,
      external,
      write: false,
      platform: 'browser',
      plugins,
      onLog(level, log, defaultHandler) {
        if (level === 'warn' && isExternalModuleDirectiveWarning(log)) return
        defaultHandler(level, log)
      },
      transform: {
        define: {
          'process.env.NODE_ENV': JSON.stringify('production'),
        },
      },
      output: {
        format,
        ...(format === 'es' ? { minifyInternalExports: false } : {}),
        dir: distDir,
        entryFileNames: '[name].js',
        minify: outputMinify,
        sourcemap: false,
        codeSplitting: false,
        postFooter: (chunk) => `\n//# sourceURL=${pathMapper(chunk.fileName)}\n`,
      },
    })

    for (const output of result.output ?? []) {
      if (output.type !== 'chunk') continue
      artifacts.push({
        fileName: output.fileName,
        path: pathMapper(output.fileName),
        type: 'application/javascript',
        text: output.code,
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
