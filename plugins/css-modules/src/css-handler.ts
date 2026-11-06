import { createLocalCssModuleSource } from './source.ts'

/**
 * CSS Module 编译 handler。构建为 Preview Worker 可加载的自包含单文件模块；
 * 协议与 `@lite-wiki/preview` 的 `PreviewContentHandler` 结构兼容——协议类型不跨包
 * import（避免包循环），由 Preview Worker 加载时的形状校验和集成测试兜底。
 */

type ContentCompileOptions = {
  contentType: string
  path: string
  purpose: 'entity' | 'preview'
  title: string
}

export function compile(source: string, options: ContentCompileOptions): string {
  return createLocalCssModuleSource(source, options.path)
}
