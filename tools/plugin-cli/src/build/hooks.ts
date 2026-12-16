import type { StoreItem } from '@lite-wiki/core'
import { assertPluginContentModules } from '@lite-wiki/core/content-modules'
import ts from '@typescript/typescript6'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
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

/** 应用构建交给快照改写钩子的输入。 */
export type PluginStoreTransformContext = {
  /** 应用当前的完整物理快照；钩子的返回值整体替换它。 */
  items: readonly StoreItem[]
  /** 应用构建提供的口令，未提供时为 undefined。 */
  password?: string
}

/** 只在 Build Host 加载的构建计划贡献。 */
export interface PluginBuildHook {
  /** 按参与构建的插件声明计算隐式依赖注入；“哪个插件使用某个框架”的策略由贡献插件自己定义。 */
  planImplicitDependencies?(plugins: readonly PluginDependencyPlanInput[]): PluginImplicitDependencyPlan
  /** 创建附加到模块产物构建的打包器插件（如 React Compiler），只在编译产物模式被调用。 */
  createModulePlugins?(options: PluginModulePluginOptions): readonly Plugin[]
  /** 应用组装完成后、写入 HTML 前改写应用快照；独立插件打包不调用。 */
  transformStoreItems?(context: PluginStoreTransformContext): readonly StoreItem[] | Promise<readonly StoreItem[]>
}

/** 只声明构建钩子，由 Build Host 在构建时调用。 */
export function definePluginBuild(hook: PluginBuildHook): PluginBuildHook {
  return Object.freeze({ ...hook })
}

/** Node 原生加载 .ts；加载插件宿主模块期间额外转译 .tsx，保留文件 URL 的依赖解析。 */
export async function importPluginHostModule(entry: URL): Promise<{ default?: unknown }> {
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      if (!url.startsWith('file:') || !new URL(url).pathname.endsWith('.tsx')) return nextLoad(url, context)
      const fileName = fileURLToPath(url)
      const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), {
        fileName,
        compilerOptions: {
          target: ts.ScriptTarget.ESNext,
          module: ts.ModuleKind.ESNext,
          jsx: ts.JsxEmit.ReactJSX,
          verbatimModuleSyntax: true
        }
      })
      return { format: 'module', shortCircuit: true, source: outputText }
    }
  })
  try {
    return await import(entry.href)
  } finally {
    hooks.deregister()
  }
}

export async function loadPluginBuildHooks(
  packages: readonly LoadedPluginPackage[]
): Promise<readonly PluginBuildHook[]> {
  const hooks: PluginBuildHook[] = []
  for (const pkg of packages) {
    if (!pkg.buildEntry) continue
    const module = await importPluginHostModule(pathToFileURL(pkg.buildEntry))
    const hook = module.default as PluginBuildHook
    if (
      !hook ||
      typeof hook !== 'object' ||
      (hook.planImplicitDependencies !== undefined && typeof hook.planImplicitDependencies !== 'function') ||
      (hook.createModulePlugins !== undefined && typeof hook.createModulePlugins !== 'function') ||
      (hook.transformStoreItems !== undefined && typeof hook.transformStoreItems !== 'function')
    ) {
      throw new Error('Invalid Plugin Build Hook: ' + pkg.manifest.id)
    }
    hooks.push(hook)
  }
  return hooks
}

/** 只检查默认导出，不调用内容模块提供函数。 */
export async function validatePluginContentModules(packages: readonly LoadedPluginPackage[]): Promise<void> {
  for (const pkg of packages) {
    if (!pkg.contentModulesEntry) continue
    const module = await importPluginHostModule(pathToFileURL(pkg.contentModulesEntry))
    assertPluginContentModules(module.default, pkg.manifest.id)
  }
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
