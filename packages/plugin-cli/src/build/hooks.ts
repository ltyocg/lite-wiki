import { pathToFileURL } from 'node:url'
import { type Plugin } from 'rolldown'
import type { LoadedPluginPackage } from '../plugin-package.ts'

/** 参与隐式依赖计划的插件声明子集。 */
export type PluginDependencyPlanInput = {
  dependencies?: Readonly<Record<string, string>>
  id: string
}

/** 插件对隐式运行时依赖注入的贡献（例如声明了 react 的插件需要 JSX/Compiler runtime）。 */
export type PluginImplicitDependencyPlan = {
  compilerRuntimeByPlugin?: Readonly<Record<string, string>>
  jsxImportSourceByPlugin?: Readonly<Record<string, string>>
}

export type PluginModulePluginOptions = {
  sourceDirectories: readonly string[]
  srcDir: string
}

/** 只在 Build Host 加载的构建计划贡献。 */
export interface PluginBuildHook {
  /** 按参与构建的插件声明计算隐式依赖注入；“哪个插件使用某个框架”的策略由贡献插件自己定义。 */
  planImplicitDependencies?(plugins: readonly PluginDependencyPlanInput[]): PluginImplicitDependencyPlan
  /** 创建附加到模块产物构建的打包器插件（如 React Compiler），只在编译产物模式被调用。 */
  createModulePlugins?(options: PluginModulePluginOptions): readonly Plugin[]
}

export async function loadPluginBuildHooks(
  packages: readonly LoadedPluginPackage[]
): Promise<readonly PluginBuildHook[]> {
  const hooks: PluginBuildHook[] = []
  for (const pkg of packages) {
    if (!pkg.buildEntry) continue
    const module = await import(pathToFileURL(pkg.buildEntry).href)
    const hook = module.default as PluginBuildHook
    if (
      !hook ||
      typeof hook !== 'object' ||
      (hook.planImplicitDependencies !== undefined && typeof hook.planImplicitDependencies !== 'function') ||
      (hook.createModulePlugins !== undefined && typeof hook.createModulePlugins !== 'function')
    ) {
      throw new Error('Invalid Plugin Build Hook: ' + pkg.manifest.id)
    }
    hooks.push(hook)
  }
  return hooks
}

export function collectImplicitDependencyPlan(
  hooks: readonly PluginBuildHook[],
  plugins: readonly PluginDependencyPlanInput[]
): { compilerRuntimeByPlugin: Record<string, string>; jsxImportSourceByPlugin: Record<string, string> } {
  const plan = {
    compilerRuntimeByPlugin: {} as Record<string, string>,
    jsxImportSourceByPlugin: {} as Record<string, string>
  }
  for (const hook of hooks) {
    if (!hook.planImplicitDependencies) continue
    const contribution = hook.planImplicitDependencies(plugins)
    for (const key of ['compilerRuntimeByPlugin', 'jsxImportSourceByPlugin'] as const) {
      const entries = contribution[key]
      if (!entries) continue
      for (const [pluginId, value] of Object.entries(entries)) {
        const existing = plan[key][pluginId]
        if (existing !== undefined && existing !== value) {
          throw new Error(`Implicit dependency plan conflict for ${pluginId}: ${existing} vs ${value}`)
        }
        plan[key][pluginId] = value
      }
    }
  }
  return plan
}

export function collectModuleBuildPlugins(
  hooks: readonly PluginBuildHook[],
  options: PluginModulePluginOptions
): readonly Plugin[] {
  return hooks.flatMap((hook) => (hook.createModulePlugins ? hook.createModulePlugins(options) : []))
}
