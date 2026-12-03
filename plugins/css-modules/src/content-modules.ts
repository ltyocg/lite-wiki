import { definePluginContentModules } from '@lite-wiki/core/content-modules'
import { runtimeGlobalSymbolDescription } from '@lite-wiki/runtime/contracts'

export const cssModuleRuntimeServiceKeyDescription = 'lite-wiki.css-modules.runtime'

export default definePluginContentModules((request) =>
  request.kind === 'compiler' && request.contentType === 'text/css' && request.path.endsWith('.module.css')
    ? createLocalCssModuleSource
    : null
)

function createLocalCssModuleSource(cssText: string, { path }: { path: string }): string {
  return `const runtime = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})]
const sharedSingletons = runtime.getSharedSingletons()
if (!sharedSingletons) throw new Error('LiteWiki shared singletons not found.')
const cssModuleRuntime = sharedSingletons.get(${JSON.stringify(cssModuleRuntimeServiceKeyDescription)})
if (!cssModuleRuntime) throw new Error('LiteWiki CSS module runtime not found.')
export default cssModuleRuntime.createModule(${JSON.stringify(cssText)}, ${JSON.stringify(path)}, import.meta.hot.signal)`
}
