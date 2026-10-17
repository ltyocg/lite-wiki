// 插件 CLI 与应用构建共用的资源构建器。
import { bundleAsync } from 'lightningcss'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { normalizePath, toSourcePath } from './paths.ts'
import type { LiteWikiResourceEntry } from './types.ts'

export async function buildResourceComponents(
  absolutePaths: string[],
  srcDir: string,
  resourceTypes: ReadonlyMap<string, string>,
  options?: {
    minify?: boolean
    pathMapper?: (relativePath: string) => string
  },
): Promise<LiteWikiResourceEntry[]> {
  const components: LiteWikiResourceEntry[] = []
  const cssModuleFiles: Array<{ absolutePath: string; relativePath: string }> = []
  const minify = options?.minify ?? true
  const pathMapper = options?.pathMapper ?? toSourcePath
  for (const absolutePath of absolutePaths) {
    const relativePath = normalizePath(path.relative(srcDir, absolutePath))
    const extension = path.extname(relativePath)
    const cssModuleFile = isCssModuleFile(relativePath)
    const type = resourceTypes.get(extension)
    if (!type) throw new Error(`不支持的资源类型: ${relativePath}`)
    if (extension === '.css' && cssModuleFile) {
      cssModuleFiles.push({ absolutePath, relativePath })
      continue
    }
    const text =
      extension === '.css'
        ? await bundleCssResource(absolutePath, srcDir, minify)
        : await fs.readFile(absolutePath, 'utf8')
    components.push({ path: pathMapper(relativePath), type, text })
  }

  if (cssModuleFiles.length > 0) {
    components.push(...(await buildCssModuleResources(cssModuleFiles, pathMapper)))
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

async function buildCssModuleResources(
  files: Array<{ absolutePath: string; relativePath: string }>,
  pathMapper: (relativePath: string) => string,
): Promise<LiteWikiResourceEntry[]> {
  const components = await Promise.all(
    files.map(async ({ absolutePath, relativePath }) => {
      return {
        fields: { resourceType: 'style' },
        path: pathMapper(relativePath),
        text: await fs.readFile(absolutePath, 'utf8'),
        type: 'text/css',
      } satisfies LiteWikiResourceEntry
    }),
  )
  return components.sort((left, right) => left.path.localeCompare(right.path))
}

function resolveCssImportPath(specifier: string, originatingFile: string, srcDir: string): string {
  if (isExternalCssImport(specifier)) throw new Error(`暂不支持外部 CSS @import: ${specifier}`)
  if (isBareCssImport(specifier)) return resolvePackageCssImport(specifier, originatingFile)
  const resolvedPath = specifier.startsWith('$:/core/')
    ? path.resolve(srcDir, specifier.slice('$:/core/'.length))
    : path.resolve(path.dirname(originatingFile), specifier)

  assertPathInSourceTree(resolvedPath, srcDir, specifier)
  return resolvedPath
}

function resolvePackageCssImport(specifier: string, originatingFile: string): string {
  try {
    return createRequire(originatingFile).resolve(specifier)
  } catch (e) {
    throw new Error(`无法解析 CSS 包导入: ${specifier}\n${e instanceof Error ? e.message : String(e)}`, { cause: e })
  }
}

function assertPathInSourceTree(resolvedPath: string, srcDir: string, specifier: string) {
  const relativePath = normalizePath(path.relative(srcDir, resolvedPath))
  if (relativePath === '' || relativePath === '.' || (!relativePath.startsWith('../') && relativePath !== '..')) return
  throw new Error(`CSS @import 超出 src 目录范围: ${specifier}`)
}

function isExternalCssImport(specifier: string): boolean {
  return /^[a-z]+:/i.test(specifier) || specifier.startsWith('//')
}

function isBareCssImport(specifier: string): boolean {
  return !specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.startsWith('lw://')
}

function isCssModuleFile(filePath: string): boolean {
  return filePath.endsWith('.module.css')
}
