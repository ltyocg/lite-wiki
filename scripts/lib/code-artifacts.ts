import {build, type Plugin} from 'rolldown'
import {sourceUrlForChunk, toVirtualPath} from './paths.ts'
import type {LiteWikiComponent, ModuleEntry} from './types.ts'

export async function buildCodeArtifacts(options: {
  bootFile: string
  distDir: string
  entries: ModuleEntry[]
  plugins: Plugin[]
  rootDir: string
}): Promise<{
  bootScript: string
  moduleComponents: LiteWikiComponent[]
}> {
  const { bootFile, distDir, entries, plugins, rootDir } = options
  const input = Object.fromEntries([
    ...entries.map((entry) => [entry.name, entry.absolutePath]),
    ['boot/boot', bootFile],
  ])

  const result = await build({
    input,
    cwd: rootDir,
    write: false,
    platform: 'browser',
    plugins,
    output: {
      format: 'es',
      dir: distDir,
      entryFileNames: '[name].js',
      chunkFileNames: '_chunks/[name]-[hash].js',
      sourcemap: false,
      postFooter: (chunk) => `\n//# sourceURL=${sourceUrlForChunk(chunk.fileName)}\n`,
    },
  })

  const components: LiteWikiComponent[] = []
  let bootScript: string | null = null

  for (const output of result.output ?? []) {
    if (output.type !== 'chunk') {
      continue
    }

    if (output.fileName === 'boot/boot.js') {
      bootScript = output.code.trim()
      continue
    }

    components.push({
      path: toVirtualPath(output.fileName),
      type: 'application/javascript',
      text: output.code,
    })
  }

  if (!bootScript) {
    throw new Error('无法生成 boot 脚本。')
  }

  return {
    bootScript,
    moduleComponents: components,
  }
}
