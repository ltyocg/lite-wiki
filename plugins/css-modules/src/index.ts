import { type ApplicationPluginModule } from '@lite-wiki/core'
import { installCssModuleRuntime, uninstallCssModuleRuntime } from './runtime-css-module.ts'

const cssModulesPlugin = {
  id: '@lite-wiki/css-modules',
  shell: false,
  version: '1.0.0',
  register() {
    installCssModuleRuntime()
  },
  deactivate() {
    uninstallCssModuleRuntime()
  },
} satisfies ApplicationPluginModule

export { cssModuleServices, type CssModuleServices } from './services.ts'
export { createCssModuleClassName, createCssModuleScopeHash } from './css-module-naming.ts'
export {
  compileLocalCssModule,
  createLocalCssModule,
  createLocalCssModuleSource,
  cssModuleRuntimeServiceKeyDescription,
  type CompiledLocalCssModule,
  type CssModuleRuntime,
  uninstallCssModuleRuntime,
} from './runtime-css-module.ts'

export default cssModulesPlugin
