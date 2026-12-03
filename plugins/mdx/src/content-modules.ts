import { type ContentModuleCompiler, definePluginContentModules } from '@lite-wiki/core/content-modules'

// 声明可在 Build Host 求值，但只在编译时加载需要 DOM shim 的 MDX 实现。
const compile: ContentModuleCompiler = async (source, options) =>
  (await import('./mdx-handler.ts')).compile(source, options)

export default definePluginContentModules((request) =>
  request.kind === 'compiler' && (request.contentType === 'text/markdown' || request.contentType === 'text/mdx')
    ? compile
    : null
)
