// 插件 CLI 与应用构建共用的资源构建器。
import type { ResourceFields } from '@lite-wiki/core'
import {
  precompiledModuleMimeType,
  prepareRuntimeModuleSource,
  runtimeGlobalSymbolDescription
} from '@lite-wiki/runtime'
import { bundleAsync } from 'lightningcss'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { transform } from 'sucrase'
import type { ModuleEntry } from './collect.ts'
import { normalizePath, toSourcePath } from './paths.ts'

export type BuildResourceEntry = {
  fields?: ResourceFields
  moduleAlias?: string
  createdAt?: string
  path: string
  type: string
  /** 文本格式的资源原文；二进制资源为 base64 编码，与 ResourceContent 的 data 约定一致。 */
  data: string
  updatedAt?: string
  /** 用户内容条目可写；默认构建产物只读。 */
  writable?: boolean
  /** 条目显式声明所属的 ResourceBundle；构建器按此归组，不解释领域分类。 */
  bundle?: { id: string; bundleType: string }
}

/** 和浏览器源码目标共用同一套模块转换，不依赖启动桥接。 */
export function precompileModule(source: string, id: string): string {
  return prepareRuntimeModuleSource(source, id, {
    transform(code, options) {
      return transform(code, { ...options, disableESTransforms: true, transforms: [...options.transforms] }).code
    }
  })
}

/**
 * 直接把 JavaScript/TypeScript/JSX 模块源码放入资源集合；浏览器端 Runtime 会在首次加载时完成类型擦除和 import 转换。
 * 源码模式的 ResourceId 保留原始扩展名，content.data 保持文件原文。
 */
export async function buildSourceModuleResources(
  entries: readonly ModuleEntry[],
  srcDir: string,
  pathMapper: (relativePath: string) => string = toSourcePath
): Promise<BuildResourceEntry[]> {
  return Promise.all(
    entries.map(async (entry) => {
      const relativePath = normalizePath(path.relative(srcDir, entry.absolutePath))
      const extension = path.extname(relativePath)
      const resourcePath = pathMapper(relativePath)
      return {
        fields: { resourceType: 'module', sourceLanguage: extension.slice(1) },
        path: resourcePath,
        type: getSourceModuleMimeType(extension),
        data: await fs.readFile(entry.absolutePath, 'utf8')
      } satisfies BuildResourceEntry
    })
  )
}

function getSourceModuleMimeType(extension: string): string {
  if (extension === '.tsx') return 'text/tsx'
  if (extension === '.jsx') return 'text/jsx'
  if (extension === '.ts') return 'text/typescript'
  return 'application/javascript'
}

export async function buildResourceComponents(
  absolutePaths: string[],
  srcDir: string,
  resourceTypes: ReadonlyMap<string, string>,
  options?: {
    minify?: boolean
    preserveSource?: boolean
    pathMapper?: (relativePath: string) => string
  }
): Promise<BuildResourceEntry[]> {
  const components: BuildResourceEntry[] = []
  const cssModuleFiles: Array<{ absolutePath: string; relativePath: string }> = []
  const minify = options?.minify ?? true
  const preserveSource = options?.preserveSource ?? false
  const pathMapper = options?.pathMapper ?? toSourcePath
  for (const absolutePath of absolutePaths) {
    const relativePath = normalizePath(path.relative(srcDir, absolutePath))
    const extension = path.extname(relativePath)
    const type = resourceTypes.get(extension)
    if (!type) throw new Error(`Unsupported resource type: ${relativePath}`)
    if (extension === '.css' && relativePath.endsWith('.module.css')) {
      cssModuleFiles.push({ absolutePath, relativePath })
      continue
    }
    const text =
      extension === '.css' && !preserveSource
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
      }
    }
  })
  return Buffer.from(result.code).toString('utf8')
}

async function buildCssModuleResources(
  files: Array<{ absolutePath: string; relativePath: string }>,
  pathMapper: (relativePath: string) => string
): Promise<BuildResourceEntry[]> {
  const components = await Promise.all(
    files.map(async ({ absolutePath, relativePath }) => {
      const sourcePath = pathMapper(relativePath)
      const source = await fs.readFile(absolutePath, 'utf8')
      // 同一份 CSS 产出两条资源：原始文本供导出和回显，.js 包装模块让 import 拿到类名映射。
      const runtimePath = `${sourcePath}.js`
      return {
        source: {
          path: sourcePath,
          data: source,
          type: 'text/css'
        } satisfies BuildResourceEntry,
        runtime: {
          path: runtimePath,
          type: precompiledModuleMimeType,
          data: precompileModule(createCssModuleRuntimeModuleSource(sourcePath), runtimePath),
          fields: { resourceType: 'module', cssModuleSource: sourcePath }
        } satisfies BuildResourceEntry
      }
    })
  )
  return components
    .flatMap(({ runtime, source }) => [source, runtime])
    .toSorted((left, right) => left.path.localeCompare(right.path))
}

function createCssModuleRuntimeModuleSource(sourcePath: string): string {
  // 生成的模块会被 new Function 执行，不能依赖 import 或打包器辅助函数，
  // 所以资源查找逻辑只能内联，Runtime 也只能通过 Symbol.for 全局入口访问。
  return `import cssText from ${JSON.stringify(sourcePath)} with { type: 'text' }
const runtime = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})]
if (!runtime) throw new Error('LiteWiki Runtime API not found.')
const sharedSingletons = runtime.getSharedSingletons()
const cssRuntime = sharedSingletons.get('lite-wiki.css-modules.runtime')
if (!cssRuntime) throw new Error('LiteWiki CSS Module runtime not found.')
export default cssRuntime.createModule(cssText, ${JSON.stringify(sourcePath)}, import.meta.hot.signal)`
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
      { cause: e }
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
