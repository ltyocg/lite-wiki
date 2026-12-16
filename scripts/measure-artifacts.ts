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
      contentCompilerExport: aliases.get('@lite-wiki/content-compiler') ?? null,
      workerResources: [...ids].filter((id) => id.startsWith('$:/plugins/@lite-wiki/worker-executor/')),
      workerExecutorExport: aliases.get('@lite-wiki/worker-executor') ?? null
    })
  )
}
