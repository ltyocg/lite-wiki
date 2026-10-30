import { runtimeGlobalSymbolDescription } from '@lite-wiki/runtime/contracts'

export const cssModuleRuntimeServiceKeyDescription = 'lite-wiki.css-modules.runtime'

export function createLocalCssModuleSource(cssText: string, modulePath: string): string {
  return `const runtime = globalThis[Symbol.for(${JSON.stringify(runtimeGlobalSymbolDescription)})]
const sharedObjects = runtime.getGlobalSharedObjectRegistry()
if (!sharedObjects) throw new Error('未找到 LiteWiki 共享对象注册表。')
const cssModuleRuntime = sharedObjects.get(${JSON.stringify(cssModuleRuntimeServiceKeyDescription)})
if (!cssModuleRuntime) throw new Error('未找到 LiteWiki CSS Module 运行时。')
export default cssModuleRuntime.createModule(${JSON.stringify(cssText)}, ${JSON.stringify(modulePath)})`
}
