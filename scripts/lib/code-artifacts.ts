import { build, type Plugin, type RolldownLog } from 'rolldown'
import type { LiteWikiBuildMode } from './build-lite-wiki.ts'
import { toSourcePath } from './paths.ts'
import type { LiteWikiResourceEntry, ModuleEntry } from './types.ts'

export type BuiltCodeArtifact = LiteWikiResourceEntry & {
  fileName: string
}

export async function buildCodeArtifacts(options: {
  chunkDirectory: string
  distDir: string
  entries: ModuleEntry[]
  external: string[]
  format?: 'es' | 'iife'
  codeSplitting?: boolean
  mode?: LiteWikiBuildMode
  pathMapper?: (fileName: string) => string
  plugins: Plugin[]
  rootDir: string
}): Promise<BuiltCodeArtifact[]> {
  const {
    chunkDirectory,
    distDir,
    entries,
    external,
    format = 'es',
    codeSplitting = true,
    mode = 'production',
    pathMapper = toSourcePath,
    plugins,
    rootDir,
  } = options
  const input = Object.fromEntries(entries.map((entry) => [entry.name, entry.absolutePath]))

  const result = await build({
    input,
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
        'process.env.NODE_ENV': JSON.stringify(mode),
      },
    },
    output: {
      format,
      dir: distDir,
      entryFileNames: '[name].js',
      chunkFileNames: `${chunkDirectory}/[name]-[hash].js`,
      minify: mode === 'production',
      sourcemap: false,
      codeSplitting,
      postFooter: (chunk) => `\n//# sourceURL=${pathMapper(chunk.fileName)}\n`,
    },
  })

  const artifacts: BuiltCodeArtifact[] = []
  for (const output of result.output ?? []) {
    if (output.type !== 'chunk') continue
    artifacts.push({
      fileName: output.fileName,
      path: pathMapper(output.fileName),
      type: 'application/javascript',
      text: output.code,
    })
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
