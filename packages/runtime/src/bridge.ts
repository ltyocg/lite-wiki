/** Boot、Core 和共享 Runtime 之间的浏览器启动协议。 */
export const runtimeCompilerResourceId = '$:/core/platform/compiler.js'
export const systemMainPath = '$:/core/application/main.js'

export interface ModuleResource {
  id: string
  content: {
    mimeType: string
    data: string
  }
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
