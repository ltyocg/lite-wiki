import { assertPluginId } from '../kernel/plugin-manifest.ts'
import type { StoreItem } from '../kernel/resources.ts'

/** 插件 HTML 渲染器；返回数组而不是单个元素，Promise 无法匹配该返回类型，async 实现在编译期即被拒绝。 */
export type PluginHtmlRenderer = (items: readonly StoreItem[]) => readonly HTMLElement[]

/** HTML 生成和运行时激活是独立协议。 */
export interface PluginHtmlDefinition {
  id: string
  html: PluginHtmlRenderer
}

export function assertPluginHtmlDefinition(plugin: PluginHtmlDefinition): void {
  assertPluginId(plugin.id)
  if (typeof plugin.html !== 'function') throw new Error('Plugin ' + plugin.id + ' HTML renderer must be a function.')
}

/** 声明插件的静态 HTML 渲染器；Core 在同步时执行并校验渲染结果。 */
export function definePluginHtml(render: PluginHtmlRenderer): PluginHtmlRenderer {
  if (typeof render !== 'function') throw new Error('Plugin HTML renderer must be a function.')
  return Object.freeze(render)
}
