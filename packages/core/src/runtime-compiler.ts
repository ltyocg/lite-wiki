import { type RuntimeCompilerTransformOptions, runtimeGlobalApi } from '@lite-wiki/runtime'
import { transform } from 'sucrase'

runtimeGlobalApi.publishRuntimeCompiler({
  transform(source: string, options: RuntimeCompilerTransformOptions): string {
    return transform(source, {
      disableESTransforms: true,
      filePath: options.filePath,
      jsxRuntime: options.jsxRuntime,
      production: options.production,
      transforms: [...options.transforms],
    }).code
  },
})
