import {bundleAsync} from 'lightningcss'
import fs from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {normalizePath, toVirtualPath} from './paths.ts'
import type {LiteWikiComponent} from './types.ts'

export async function buildResourceComponents(
  absolutePaths: string[],
  srcDir: string,
  resourceTypes: ReadonlyMap<string, string>,
  options?: {
    minify?: boolean
  },
): Promise<LiteWikiComponent[]> {
  const components: LiteWikiComponent[] = []
  const minify = options?.minify ?? true

  for (const absolutePath of absolutePaths) {
    const relativePath = normalizePath(path.relative(srcDir, absolutePath))
    const extension = path.extname(relativePath)
    const type = resourceTypes.get(extension)

    if (!type) {
      throw new Error(`不支持的资源类型: ${relativePath}`)
    }

    const text = extension === '.css'
      ? await bundleCssResource(absolutePath, srcDir, minify)
      : await fs.readFile(absolutePath, 'utf8')

    components.push({
      path: toVirtualPath(relativePath),
      type,
      text,
    })
  }

  return components
}

async function bundleCssResource(absolutePath: string, srcDir: string, minify: boolean): Promise<string> {
  const result = await bundleAsync({
    filename: absolutePath,
    minify,
    resolver: {
      read(file) {
        return fs.readFile(file, 'utf8')
      },
      resolve(specifier, originatingFile) {
        return resolveCssImportPath(specifier, originatingFile, srcDir)
      },
    },
  })

  return Buffer.from(result.code).toString('utf8')
}

function resolveCssImportPath(specifier: string, originatingFile: string, srcDir: string): string {
  if (isExternalCssImport(specifier)) {
    throw new Error(`暂不支持外部 CSS @import: ${specifier}`)
  }

  if (isBareCssImport(specifier)) {
    return resolvePackageCssImport(specifier, originatingFile)
  }

  const resolvedPath = specifier.startsWith('$:/')
    ? path.resolve(srcDir, specifier.slice(3))
    : path.resolve(path.dirname(originatingFile), specifier)

  assertPathInSourceTree(resolvedPath, srcDir, specifier)
  return resolvedPath
}

function resolvePackageCssImport(specifier: string, originatingFile: string): string {
  const require = createRequire(originatingFile)

  try {
    return require.resolve(specifier)
  } catch (error) {
    throw new Error(
      `无法解析 CSS 包导入: ${specifier}\n${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

function assertPathInSourceTree(resolvedPath: string, srcDir: string, specifier: string) {
  const relativePath = normalizePath(path.relative(srcDir, resolvedPath))
  if (relativePath === '' || relativePath === '.' || (!relativePath.startsWith('../') && relativePath !== '..')) {
    return
  }

  throw new Error(`CSS @import 超出 src 目录范围: ${specifier}`)
}

function isExternalCssImport(specifier: string): boolean {
  return /^[a-z]+:/i.test(specifier) || specifier.startsWith('//')
}

function isBareCssImport(specifier: string): boolean {
  return !specifier.startsWith('.')
    && !specifier.startsWith('/')
    && !specifier.startsWith('$:/')
}
