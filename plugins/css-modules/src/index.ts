import { type ApplicationPluginModule, sharedObjectRegistryCapability } from '@lite-wiki/core'
import { installCssModuleRuntime, uninstallCssModuleRuntime } from './runtime-css-module.ts'

const cssModulesPlugin = {
  id: '@lite-wiki/css-modules',
  shell: false,
  version: '1.0.0',
  register(context) {
    installCssModuleRuntime(context.capabilities.get(sharedObjectRegistryCapability))
  },
  deactivate(context) {
    uninstallCssModuleRuntime(context.capabilities.get(sharedObjectRegistryCapability))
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
