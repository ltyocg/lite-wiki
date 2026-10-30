/** Boot、Core 和共享 Runtime 之间的浏览器启动协议。 */
export const runtimeCompilerResourceId = '$:/core/compiler.js'
export const systemMainPath = '$:/core/main.js'

/** 模块加载器需要的最小资源输入；调用方已完成资源版本选择。 */
export type ModuleResource = {
  id: string
  content: {
    mimeType: string
    data: string
  }
}

export function isTextMimeType(mimeType: string): boolean {
  return (
    mimeType.startsWith('text/') ||
    mimeType === 'application/javascript' ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    mimeType === 'image/svg+xml'
  )
}

export type RuntimeCompilerTransformOptions = {
  filePath: string
  jsxRuntime?: 'automatic'
  production?: boolean
  transforms: readonly ('typescript' | 'jsx' | 'imports')[]
}

/** 通用语法分析结果，供调用方实现自己的源码转换。 */
export type RuntimeParsedSource = {
  tokens: readonly {
    start: number
    end: number
    scopeDepth: number
    isType: boolean
    identifierRole: number | null
  }[]
  scopes: readonly { startTokenIndex: number; endTokenIndex: number; isFunctionScope: boolean }[]
}

export type RuntimeCompiler = {
  parse(source: string, options: { jsx?: boolean; typescript?: boolean }): RuntimeParsedSource
  transform(source: string, options: RuntimeCompilerTransformOptions): string
}

/** 通用 Runtime 全局桥接的符号身份；纯契约不初始化运行时。 */
export const runtimeGlobalSymbolDescription = 'lite-wiki.runtime'
