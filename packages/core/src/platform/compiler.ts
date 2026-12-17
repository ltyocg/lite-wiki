import { getRuntimeApi } from '@lite-wiki/runtime'
import { transform } from 'sucrase/dist/index.js'

getRuntimeApi().publishRuntimeCompiler({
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
