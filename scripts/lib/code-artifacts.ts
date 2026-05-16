import {build, type Plugin} from 'rolldown'
import {sourceUrlForChunk, toVirtualPath} from './paths.ts'
import type {LiteWikiComponent, LiteWikiDependencyModule, ModuleEntry} from './types.ts'

export async function buildCodeArtifacts(options: {
  bootFile?: string
  chunkDirectory: string
  distDir: string
  entries: ModuleEntry[]
  external: string[]
  pathMapper?: (fileName: string) => string
  plugins: Plugin[]
  rootDir: string
  sourceUrlMapper?: (fileName: string) => string
}): Promise<{
  bootScript: string | null
  moduleComponents: Array<LiteWikiComponent | LiteWikiDependencyModule>
}> {
  const {
    bootFile,
    chunkDirectory,
    distDir,
    entries,
    external,
    pathMapper = toVirtualPath,
    plugins,
    rootDir,
    sourceUrlMapper = (fileName) => sourceUrlForChunk(fileName, pathMapper),
  } = options
  const input = Object.fromEntries([
    ...entries.map((entry) => [entry.name, entry.absolutePath]),
    ...(bootFile ? [['boot/boot', bootFile]] : []),
  ])

  const result = await build({
    input,
    cwd: rootDir,
    external,
    write: false,
    platform: 'browser',
    plugins,
    transform: {
      define: {
        'process.env.NODE_ENV': "'production'",
      },
    },
    output: {
      format: 'es',
      dir: distDir,
      entryFileNames: '[name].js',
      chunkFileNames: `${chunkDirectory}/[name]-[hash].js`,
      minify: true,
      sourcemap: false,
      postFooter: (chunk) => `\n//# sourceURL=${sourceUrlMapper(chunk.fileName)}\n`,
    },
  })

  const components: LiteWikiComponent[] = []
  let bootScript: string | null = null

  for (const output of result.output ?? []) {
    if (output.type !== 'chunk') {
      continue
    }

    if (bootFile && output.fileName === 'boot/boot.js') {
      bootScript = output.code.trim()
      continue
    }

    components.push({
      path: pathMapper(output.fileName),
      type: 'application/javascript',
      text: output.code,
    })
  }

  if (bootFile && !bootScript) {
    throw new Error('无法生成 boot 脚本。')
  }

  return {
    bootScript,
    moduleComponents: components,
  }
}
