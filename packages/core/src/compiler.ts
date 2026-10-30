import { runtimeApi } from '@lite-wiki/runtime'
// 变换与解析器使用同一种模块构建，避免编译器同时打入两份解析实现。
import { transform } from 'sucrase/dist/index.js'
import { parse } from 'sucrase/dist/parser/index.js'

runtimeApi.publishRuntimeCompiler({
  parse(source, options) {
    return parse(source, options.jsx ?? false, options.typescript ?? false, false)
  },
  transform(source, options) {
    return transform(source, {
      disableESTransforms: true,
      filePath: options.filePath,
      jsxRuntime: options.jsxRuntime,
      production: options.production,
      transforms: [...options.transforms]
    }).code
  }
})
