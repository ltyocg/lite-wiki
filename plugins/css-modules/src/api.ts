export const cssModuleContentType = 'text/x-css-module'

export { ensureCssModuleRuntime, disposeCssModuleRuntime, compileLocalCssModule } from './runtime-css-module.ts'
export type { CssModuleRuntime, CompiledLocalCssModule } from './runtime-css-module.ts'
export { createCssModuleClassName, createCssModuleScopeHash } from './css-module-naming.ts'
