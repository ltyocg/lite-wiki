import type { ApplicationHost } from '../application/contracts.ts'
import type { StoreItem } from '../resources.ts'

/** 根据包声明和约定入口生成并随 Bundle 保存的插件资源声明。 */
export interface PluginManifest {
  id: string
  version: string
  /** 可选的浏览器激活入口资源地址。 */
  entry?: string
  /** 从 package.json dependencies 投影的直接插件依赖；不包含普通库。 */
  pluginDependencies: readonly string[]
  /** 构建时锁定的共享依赖入口；与 package.json 的版本范围不同。 */
  dependencyRequirements?: PluginDependencyRequirements
  /** 约定的启动门禁入口在浏览器中的资源地址。 */
  gate?: string
  html?: string
  /** 约定的应用主界面入口在浏览器中的资源地址。 */
  ui?: string
  /** 约定的内容模块提供者入口在 Worker 中的资源地址。 */
  contentModules?: string
}

export type PluginDependencyRequirements = Readonly<
  Record<string, { version: string; modules: Readonly<Record<string, string>> }>
>

/** 插件 HTML 渲染器；返回数组而不是单个元素，Promise 无法匹配该返回类型，async 实现在编译期即被拒绝。 */
export type PluginHtmlRenderer = (items: readonly StoreItem[]) => readonly HTMLElement[]

/** HTML 生成和运行时激活是独立协议。 */
export interface PluginHtmlDefinition {
  id: string
  html: PluginHtmlRenderer
}

const pluginIdMaxLength = 214
const npmPackagePartPattern = '[a-z0-9._-]+'
const scopedPluginIdPattern = '@' + npmPackagePartPattern + '/(?!\\.)' + npmPackagePartPattern
const unscopedPluginIdPattern = '(?![._-])(?!node_modules$|favicon\\.ico$)' + npmPackagePartPattern
const pluginIdPattern = new RegExp('^(?:' + scopedPluginIdPattern + '|' + unscopedPluginIdPattern + ')$')

export function isPluginId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= pluginIdMaxLength && pluginIdPattern.test(value)
}

export function assertPluginId(value: unknown): asserts value is string {
  if (!isPluginId(value))
    throw new Error(
      'Invalid plugin ID format: ' + String(value) + '. Expected name or @scope/name, up to 214 characters.'
    )
}

export function assertPluginManifest(value: unknown): asserts value is PluginManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Plugin Manifest must be an object.')
  const manifest = value as PluginManifest
  assertPluginId(manifest.id)
  if (!Array.isArray(manifest.pluginDependencies))
    throw new Error('Plugin Manifest pluginDependencies must be an array: ' + manifest.id)
  const pluginDependencies = new Set<string>()
  for (const id of manifest.pluginDependencies) {
    assertPluginId(id)
    if (pluginDependencies.has(id)) throw new Error(`Duplicate Plugin dependency: ${manifest.id} -> ${id}`)
    pluginDependencies.add(id)
  }
  if (typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error('Plugin Manifest version cannot be empty: ' + manifest.id)
  }
  const prefix = '$:/plugins/' + manifest.id + '/'
  const assertPath = (path: unknown) => {
    if (typeof path !== 'string' || !path.startsWith(prefix) || path.includes('/../') || path.includes('/./')) {
      throw new Error('Plugin Manifest resource is outside its namespace: ' + String(path))
    }
  }
  if (manifest.entry !== undefined) {
    assertPath(manifest.entry)
    if (!/^index\.(?:js|ts|tsx)$/.test(manifest.entry.slice(prefix.length))) {
      throw new Error('Plugin Manifest entry must be index.js, index.ts or index.tsx: ' + manifest.id)
    }
  }
  if (manifest.gate !== undefined) assertPath(manifest.gate)
  if (manifest.html !== undefined) assertPath(manifest.html)
  if (manifest.ui !== undefined) assertPath(manifest.ui)
  if (manifest.contentModules !== undefined) assertPath(manifest.contentModules)
  if (manifest.dependencyRequirements !== undefined) {
    if (!isMapping(manifest.dependencyRequirements)) throw new Error(`Invalid dependency requirements: ${manifest.id}`)
    for (const [name, requirement] of Object.entries(manifest.dependencyRequirements)) {
      if (
        !isPluginId(name) ||
        !isMapping(requirement) ||
        typeof requirement.version !== 'string' ||
        !requirement.version.trim() ||
        !isMapping(requirement.modules) ||
        Object.keys(requirement.modules).length === 0
      ) {
        throw new Error(`Invalid dependency requirement: ${manifest.id} -> ${name}`)
      }
      for (const [alias, id] of Object.entries(requirement.modules)) {
        if (
          (alias !== name && !alias.startsWith(`${name}/`)) ||
          typeof id !== 'string' ||
          !id.startsWith('$:/dependencies/') ||
          id.startsWith('$:/dependencies/_chunks/')
        ) {
          throw new Error(`Invalid dependency module requirement: ${manifest.id} -> ${alias}`)
        }
      }
    }
  }
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 仅用声明规划启动：每个插件只出现一次，且排在它的所有依赖之后。 */
export function planPluginActivation(
  manifests: readonly PluginManifest[],
  roots: readonly string[] = manifests.map(({ id }) => id)
): readonly PluginManifest[] {
  const byId = new Map<string, PluginManifest>()
  for (const manifest of manifests) {
    if (byId.has(manifest.id)) throw new Error('Duplicate Plugin ID: ' + manifest.id)
    byId.set(manifest.id, manifest)
  }
  const completed = new Set<string>()
  const visiting = new Set<string>()
  const ordered: PluginManifest[] = []
  const visit = (id: string) => {
    if (completed.has(id)) return
    if (visiting.has(id)) {
      const path = [...visiting]
      throw new Error('Plugin dependency cycle: ' + [...path.slice(path.indexOf(id)), id].join(' -> '))
    }
    const manifest = byId.get(id)
    if (!manifest) throw new Error('Plugin dependency is missing or disabled: ' + [...visiting, id].join(' -> '))
    visiting.add(id)
    for (const dependency of manifest.pluginDependencies.toSorted()) visit(dependency)
    visiting.delete(id)
    completed.add(id)
    ordered.push(manifest)
  }
  for (const id of roots.toSorted()) visit(id)
  return ordered
}

export function assertPluginHtmlDefinition(plugin: PluginHtmlDefinition): void {
  assertPluginId(plugin.id)
  if (typeof plugin.html !== 'function') throw new Error('Plugin ' + plugin.id + ' HTML renderer must be a function.')
}

export interface ApplicationUIChoice {
  pluginId: string
  entry: string
  unavailableReason?: string
}

/** 选择一个主界面时，只禁用其余主界面插件，非主界面插件的启用状态不变。 */
export function planApplicationUIChoices(plugins: readonly PluginManifest[]): readonly ApplicationUIChoice[] {
  const candidates = plugins.flatMap(({ id, ui }) => (ui === undefined ? [] : [{ pluginId: id, entry: ui }]))
  if (candidates.length === 0) throw new Error('Expected at least one enabled Application UI.')
  if (candidates.length === 1) return candidates

  const choices = candidates.map((candidate): ApplicationUIChoice => {
    try {
      planPluginActivation(plugins.filter(({ id, ui }) => ui === undefined || id === candidate.pluginId))
      return candidate
    } catch (error) {
      return { ...candidate, unavailableReason: error instanceof Error ? error.message : String(error) }
    }
  })
  if (choices.every(({ unavailableReason }) => unavailableReason !== undefined)) {
    throw new Error(
      'No Application UI can be enabled on its own:\n' +
        choices.map(({ pluginId, unavailableReason }) => `${pluginId}: ${unavailableReason}`).join('\n')
    )
  }
  return choices
}

/** 启动门禁的输入；可以读取宿主，但此时其他插件尚未激活。 */
export interface PluginGateContext {
  readonly pluginId: string
  readonly signal: AbortSignal
  readonly application: ApplicationHost
}

/** 启动门禁：在选择主界面和激活插件之前执行；返回值在本次启动中交给同一插件的 activate。 */
export type PluginGate = (context: PluginGateContext) => unknown | Promise<unknown>

/** 只声明启动门禁，由 Core 在应用启动时调用。 */
export function definePluginGate(gate: PluginGate): PluginGate {
  if (typeof gate !== 'function') throw new Error('Plugin gate must be a function.')
  return Object.freeze(gate)
}

export interface PluginContext {
  readonly pluginId: string
  readonly signal: AbortSignal
  readonly application: ApplicationHost
  /** 启动门禁的返回值；插件没有声明门禁时为 undefined。 */
  readonly gateResult: unknown

  /** 创建资源后立即登记；停止时先中止信号，再逆序等待清理完成。 */
  onDispose(cleanup: () => void | Promise<void>): void

  /** 本次激活期间保存 HTML 前改写物理快照；多个插件按激活顺序依次改写，停止时移除。 */
  transformSavedHtml(transform: SavedHtmlTransform): void
}

/** 保存 HTML 前改写物理快照；返回值只写入导出的 HTML，不写回 Store。 */
export type SavedHtmlTransform = (items: readonly StoreItem[]) => readonly StoreItem[] | Promise<readonly StoreItem[]>

export interface PluginModule {
  activate?(context: PluginContext): void | Promise<void>
}

export function definePlugin(module: PluginModule): PluginModule {
  return Object.freeze({ ...module })
}

/** 包装插件 HTML 渲染器；与 definePlugin 一样是纯描述入口，接入 Core 的校验和挂载发生在同步时。 */
export function definePluginHtml(render: PluginHtmlRenderer): PluginHtmlRenderer {
  if (typeof render !== 'function') throw new Error('Plugin HTML renderer must be a function.')
  return Object.freeze(render)
}
