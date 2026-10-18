import { publishRuntimeCompiler, type RuntimeCompilerTransformOptions } from '@lite-wiki/runtime-bridge'
import { transform } from 'sucrase'

publishRuntimeCompiler({
  transform(source: string, options: RuntimeCompilerTransformOptions): string {
    const transformed = transform(source, {
      filePath: options.filePath,
      jsxRuntime: options.jsxRuntime,
      production: options.production,
      transforms: [...options.transforms],
    }).code
    return repairGeneratedHelperBoundaries(transformed)
  },
})

function repairGeneratedHelperBoundaries(source: string): string {
  return source.replace(
    /\b(return|throw|yield|await)(?=_(?:nullishCoalesce|optionalChain|optionalCall|interopRequireDefault|interopRequireWildcard|jsx|jsxs|createElement|extends|objectWithoutProperties|objectSpread)\b)/g,
    '$1 ',
  )
}
