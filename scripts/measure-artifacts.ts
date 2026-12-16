import { readFile } from 'node:fs/promises'
import { inspectBuiltArtifact } from './lib/built-artifact.ts'

const files = process.argv.slice(2)
if (!files.length) throw new Error('用法：node ./scripts/measure-artifacts.ts <HTML 路径...>')

for (const file of files) {
  const { aliases, bytes, ids, plugins } = inspectBuiltArtifact(await readFile(file, 'utf8'))
  console.log(
    JSON.stringify({
      file,
      bytes,
      plugins: plugins.map(({ id }) => id),
      previewResources: [...ids].filter((id) => id.startsWith('$:/plugins/@lite-wiki/preview/')),
      previewExport: aliases.get('@lite-wiki/preview') ?? null
    })
  )
}
