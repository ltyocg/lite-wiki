import type { RuntimeParsedSource } from '@lite-wiki/runtime'
import { pathToFileURL } from 'node:url'
import { parse } from 'sucrase/dist/parser/index.js'
import type { LoadedPluginPackage } from '../plugin-package.ts'

/** 只在 Build Host 加载的源码转换贡献。 */
export interface PluginBuildHook {
  instrumentModule?(source: string, parsed: RuntimeParsedSource): string
}

export async function loadPluginBuildHooks(
  packages: readonly LoadedPluginPackage[],
): Promise<readonly PluginBuildHook[]> {
  const hooks: PluginBuildHook[] = []
  for (const pkg of packages) {
    if (!pkg.buildEntry) continue
    const module = await import(pathToFileURL(pkg.buildEntry).href)
    const hook = module.default as PluginBuildHook
    if (
      !hook ||
      typeof hook !== 'object' ||
      (hook.instrumentModule !== undefined && typeof hook.instrumentModule !== 'function')
    ) {
      throw new Error('Invalid Plugin Build Hook: ' + pkg.manifest.id)
    }
    hooks.push(hook)
  }
  return hooks
}

export function createBuildInstrumentation(hooks: readonly PluginBuildHook[]) {
  const transforms = hooks.flatMap((hook) => (hook.instrumentModule ? [hook.instrumentModule] : []))
  if (!transforms.length) return undefined
  return (source: string, parsed: RuntimeParsedSource): string => {
    let result = source
    for (const transform of transforms) {
      result = transform(result, parsed)
      parsed = parse(result, true, true, false)
    }
    return result
  }
}
