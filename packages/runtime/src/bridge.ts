/** Boot、Core 与 Runtime 共用的纯契约，不依赖 Loader 和全局桥接实现。 */
export const runtimeCompilerResourceId = '$:/core/platform/compiler.js'
export const systemMainPath = '$:/core/main.js'
/** 已完成模块请求和导出转换、可由 Loader 直接执行的函数体。 */
export const precompiledModuleMimeType = 'text/x-lite-wiki-module'

export interface ModuleResource {
  id: string
  content: {
    mimeType: string
    data: string
  }
}

/** 合并多份模块别名声明；同一别名指向不同资源时抛出冲突错误。 */
export function mergeModuleAliasRecords(
  sources: Iterable<Readonly<Record<string, string>> | undefined>
): Record<string, string> {
  const moduleAliases = new Map<string, string>()
  for (const source of sources)
    for (const [alias, id] of Object.entries(source ?? {})) {
      if (moduleAliases.has(alias) && moduleAliases.get(alias) !== id)
        throw new Error('Module alias conflict: ' + alias)
      moduleAliases.set(alias, id)
    }
  return Object.fromEntries(moduleAliases)
}

export function isJavaScriptMimeType(mimeType: string): boolean {
  return mimeType === 'application/javascript' || mimeType === 'text/javascript'
}

export function isTextMimeType(mimeType: string): boolean {
  return (
    mimeType.startsWith('text/') ||
    isJavaScriptMimeType(mimeType) ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    mimeType === 'image/svg+xml'
  )
}

export interface RuntimeCompilerTransformOptions {
  filePath: string
  jsxRuntime?: 'automatic'
  production?: boolean
  transforms: readonly ('typescript' | 'jsx' | 'imports')[]
}

export interface RuntimeCompiler {
  transform(source: string, options: RuntimeCompilerTransformOptions): string
}

/** 通用 Runtime 全局桥接的符号身份；纯契约不初始化运行时。 */
export const runtimeGlobalSymbolDescription = 'lite-wiki.runtime'
