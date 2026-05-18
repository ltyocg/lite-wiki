import {transform} from 'lightningcss'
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

    const sourceText = await fs.readFile(absolutePath, 'utf8')

    components.push({
      path: toVirtualPath(relativePath),
      type,
      text: minifyResourceText(sourceText, extension),
    })
  }

  return components
}

function minifyResourceText(sourceText: string, extension: string): string {
  if (extension === '.css') {
    return Buffer.from(transform({
      filename: 'inline.css',
      code: Buffer.from(sourceText),
      minify: true,
    }).code).toString('utf8')
  }

  return sourceText
}
