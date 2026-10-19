import { publishRuntimeCompiler, type RuntimeCompilerTransformOptions } from '@lite-wiki/runtime'
import { transform } from 'sucrase'

publishRuntimeCompiler({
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
