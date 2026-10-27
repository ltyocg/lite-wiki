// 插件 CLI 与应用构建共用的资源构建器。
import type { ResourceFields } from '@lite-wiki/core'
import { runtimeGlobalSymbolDescription } from '@lite-wiki/runtime'
import { bundleAsync } from 'lightningcss'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { normalizePath, toSourcePath } from './paths.ts'

export type BuildResourceEntry = {
  fields?: ResourceFields
  createdAt?: string
  path: string
  type: string
  /** 文本格式的资源原文；二进制资源为 base64 编码，与 ResourceContent 的 data 约定一致。 */
  data: string
  updatedAt?: string
}

export async function buildResourceComponents(
  absolutePaths: string[],
  srcDir: string,
  resourceTypes: ReadonlyMap<string, string>,
  options?: {
    minify?: boolean
    pathMapper?: (relativePath: string) => string
  },
): Promise<BuildResourceEntry[]> {
  const components: BuildResourceEntry[] = []
  const cssModuleFiles: Array<{ absolutePath: string; relativePath: string }> = []
  const minify = options?.minify ?? true
  const pathMapper = options?.pathMapper ?? toSourcePath
  for (const absolutePath of absolutePaths) {
    const relativePath = normalizePath(path.relative(srcDir, absolutePath))
    const extension = path.extname(relativePath)
    const cssModuleFile = isCssModuleFile(relativePath)
    const type = resourceTypes.get(extension)
    if (!type) throw new Error(`Unsupported resource type: ${relativePath}`)
    if (extension === '.css' && cssModuleFile) {
      cssModuleFiles.push({ absolutePath, relativePath })
      continue
    }
    const text =
      extension === '.css'
        ? await bundleCssResource(absolutePath, srcDir, minify)
        : await fs.readFile(absolutePath, 'utf8')
    components.push({ path: pathMapper(relativePath), type, data: text })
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
): Promise<BuildResourceEntry[]> {
  const components = await Promise.all(
    files.map(async ({ absolutePath, relativePath }) => {
      const sourcePath = pathMapper(relativePath)
      const source = await fs.readFile(absolutePath, 'utf8')
      // 同一份 CSS 产出两条资源：原始文本供导出和回显，.js 包装模块让 import 拿到类名映射。
      return {
        source: {
          fields: { resourceType: 'style' },
          path: sourcePath,
          data: source,
          type: 'text/css',
        } satisfies BuildResourceEntry,
        runtime: {
          fields: { resourceType: 'module', cssModuleSource: sourcePath },
          path: `${sourcePath}.js`,
          data: createCssModuleRuntimeModuleSource(sourcePath),
          type: 'application/javascript',
        } satisfies BuildResourceEntry,
      }
    }),
  )
  return components
    .flatMap(({ runtime, source }) => [source, runtime])
    .toSorted((left, right) => left.path.localeCompare(right.path))
}

function createCssModuleRuntimeModuleSource(sourcePath: string): string {
  // 生成的模块会被 new Function 执行，不能依赖 import 或打包器辅助函数，
  // 所以资源查找和层级选择逻辑只能内联，Runtime 也只能通过 Symbol.for 全局入口访问。
  return `const runtime = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})]
if (!runtime) throw new Error('LiteWiki Runtime API not found.')
const records = runtime.readRuntimeBridge()
const candidates = records.filter((record) => record?.id === ${JSON.stringify(sourcePath)})
const record = candidates.find((candidate) => candidate.layer === 'ephemeral') ??
  candidates.find((candidate) => candidate.layer === 'document') ??
  candidates.find((candidate) => candidate.layer === 'bundled')
if (!record || record.content?.mimeType !== 'text/css') throw new Error('CSS Module resource not found: ${sourcePath}')
const sharedObjects = runtime.getGlobalSharedObjectRegistry()
const cssRuntime = sharedObjects.get('lite-wiki.css-modules.runtime')
if (!cssRuntime) throw new Error('LiteWiki CSS Module runtime not found.')
export default cssRuntime.createModule(record.content.data, ${JSON.stringify(sourcePath)})`
}

function resolveCssImportPath(specifier: string, originatingFile: string, srcDir: string): string {
  if (isExternalCssImport(specifier)) throw new Error(`External CSS @import is not supported yet: ${specifier}`)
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
    throw new Error(
      `Unable to resolve CSS package import: ${specifier}\n${e instanceof Error ? e.message : String(e)}`,
      { cause: e },
    )
  }
}

function assertPathInSourceTree(resolvedPath: string, srcDir: string, specifier: string) {
  const relativePath = normalizePath(path.relative(srcDir, resolvedPath))
  if (relativePath === '' || relativePath === '.' || (!relativePath.startsWith('../') && relativePath !== '..')) return
  throw new Error(`CSS @import is outside the src directory: ${specifier}`)
}

function isExternalCssImport(specifier: string): boolean {
  // 协议 URL 和协议相对地址（//cdn/...）都指向包外资源，构建期无法内联。
  return /^[a-z]+:/i.test(specifier) || specifier.startsWith('//')
}

function isBareCssImport(specifier: string): boolean {
  return !specifier.startsWith('.') && !specifier.startsWith('/')
}

function isCssModuleFile(filePath: string): boolean {
  return filePath.endsWith('.module.css')
}
