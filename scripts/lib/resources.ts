import fs from 'node:fs/promises'
import path from 'node:path'
import {normalizePath, toVirtualPath} from './paths.ts'
import type {LiteWikiComponent} from './types.ts'

export async function buildResourceComponents(
  absolutePaths: string[],
  srcDir: string,
  resourceTypes: ReadonlyMap<string, string>,
): Promise<LiteWikiComponent[]> {
  const components: LiteWikiComponent[] = []

  for (const absolutePath of absolutePaths) {
    const relativePath = normalizePath(path.relative(srcDir, absolutePath))
    const extension = path.extname(relativePath)
    const type = resourceTypes.get(extension)

    if (!type) {
      throw new Error(`不支持的资源类型: ${relativePath}`)
    }

    components.push({
      path: toVirtualPath(relativePath),
      type,
      text: await fs.readFile(absolutePath, 'utf8'),
    })
  }

  return components
}
