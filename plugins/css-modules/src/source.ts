import { runtimeGlobalSymbolDescription } from '@lite-wiki/runtime/contracts'

export const cssModuleContentType = 'text/x-css-module'
export const cssModuleRuntimeServiceKeyDescription = 'lite-wiki.css-modules.runtime'

export function createLocalCssModuleSource(cssText: string, modulePath: string): string {
  return `const runtime = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})]
const sharedSingletons = runtime.getSharedSingletons()
if (!sharedSingletons) throw new Error('LiteWiki shared singletons not found.')
const cssModuleRuntime = sharedSingletons.get(${JSON.stringify(cssModuleRuntimeServiceKeyDescription)})
if (!cssModuleRuntime) throw new Error('LiteWiki CSS module runtime not found.')
export default cssModuleRuntime.createModule(${JSON.stringify(cssText)}, ${JSON.stringify(modulePath)}, import.meta.hot.signal)`
}
