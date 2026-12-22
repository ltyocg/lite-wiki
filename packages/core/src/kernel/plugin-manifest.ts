import { precompiledModuleMimeType } from '@lite-wiki/runtime/contracts'
import type { PluginResourceBundle } from './resources.ts'

export interface PluginIdentity {
  id: string
  /** 从 package.json dependencies 投影的直接插件依赖；不包含普通库。 */
  pluginDependencies: readonly string[]
  /** 不扩大组合；只有双方同时启用时才建立激活顺序。 */
  optionalPluginDependencies?: readonly string[]
}

/** 根据包声明和约定入口生成并随 Bundle 保存的插件资源声明。 */
export interface PluginManifest extends PluginIdentity {
  version: string
  /** 声明了 prepare 时指向生命周期模块。 */
  prepare?: string
  /** 声明了 activate 时指向生命周期模块。 */
  activate?: string
  /** 构建时锁定的共享依赖入口；与 package.json 的版本范围不同。 */
  dependencyRequirements?: PluginDependencyRequirements
  /** 插件私有的 classic Worker 启动脚本，以及通过其 Loader 加载的模块。 */
  worker?: { entry: string; modules: readonly string[] }
  html?: string
  /** 约定的应用主界面入口在浏览器中的资源地址。 */
  ui?: string
  /** 内容模块提供者的入口资源地址；主线程与 Worker 共用。 */
  contentModules?: string
}

export type PluginDependencyRequirements = Readonly<
  Record<string, { version: string; modules: Readonly<Record<string, string>> }>
>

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

export function createPluginResourcePath(pluginId: string, relativePath: string): string {
  assertPluginId(pluginId)
  const normalizedPath = relativePath.replaceAll('\\', '/').replace(/^\/+/, '')
  const throwInvalidPath = (): never => {
    throw new Error(`Invalid plugin resource relative path: ${relativePath}`)
  }
  if (normalizedPath === '' || normalizedPath.includes('?') || normalizedPath.includes('#')) throwInvalidPath()
  const segments: string[] = []
  for (const segment of normalizedPath.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) throwInvalidPath()
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  if (segments.length === 0) throwInvalidPath()
  return `$:/plugins/${pluginId}/${segments.join('/')}`
}

export function assertPluginIdentity(identity: PluginIdentity): void {
  assertPluginId(identity.id)
  if (identity.id === '@lite-wiki/core') throw new Error('@lite-wiki/core cannot be a Plugin.')
  if (!Array.isArray(identity.pluginDependencies))
    throw new Error('Plugin Manifest pluginDependencies must be an array: ' + identity.id)
  const pluginDependencies = new Set<string>()
  for (const id of identity.pluginDependencies) {
    assertPluginId(id)
    if (pluginDependencies.has(id)) throw new Error(`Duplicate Plugin dependency: ${identity.id} -> ${id}`)
    pluginDependencies.add(id)
  }
  if (identity.optionalPluginDependencies !== undefined) {
    if (!Array.isArray(identity.optionalPluginDependencies))
      throw new Error('Plugin Manifest optionalPluginDependencies must be an array: ' + identity.id)
    for (const id of identity.optionalPluginDependencies) {
      assertPluginId(id)
      if (id === identity.id || id === '@lite-wiki/core' || id === '@lite-wiki/runtime')
        throw new Error(`Invalid optional Plugin dependency: ${identity.id} -> ${id}`)
      if (pluginDependencies.has(id)) throw new Error(`Duplicate Plugin dependency: ${identity.id} -> ${id}`)
      pluginDependencies.add(id)
    }
  }
}

export function assertPluginManifest(value: unknown): asserts value is PluginManifest {
  validatePluginManifest(value)
}

/** 入口声明和包内引用共用同一次枚举，Store 无须解释扩展点。 */
function validatePluginManifest(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Plugin Manifest must be an object.')
  const manifest = value as PluginManifest
  assertPluginIdentity(manifest)
  if (typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error('Plugin Manifest version cannot be empty: ' + manifest.id)
  }
  // 不能把旧产物当作没有生命周期入口的插件，否则可能跳过必需的启动准备。
  for (const field of ['entry', 'gate']) {
    if (Object.hasOwn(manifest, field)) throw new Error(`Unsupported Plugin Manifest field ${field}: ${manifest.id}`)
  }
  const prefix = '$:/plugins/' + manifest.id + '/'
  const assertPath = (path: unknown) => {
    if (typeof path !== 'string' || !path.startsWith(prefix) || path.includes('/../') || path.includes('/./')) {
      throw new Error('Plugin Manifest resource is outside its namespace: ' + String(path))
    }
  }
  const paths = [manifest.prepare, manifest.activate, manifest.html, manifest.ui, manifest.contentModules].filter(
    (path) => path !== undefined
  )
  for (const path of paths) assertPath(path)
  if (manifest.prepare && manifest.activate && manifest.prepare !== manifest.activate)
    throw new Error('Plugin Manifest lifecycle hooks must share one resource: ' + manifest.id)
  const lifecycle = manifest.prepare ?? manifest.activate
  if (lifecycle !== undefined && lifecycle !== `${prefix}lifecycle.js` && lifecycle !== `${prefix}lifecycle.ts`)
    throw new Error('Invalid Plugin Manifest lifecycle entry: ' + lifecycle)
  const workerScripts: string[] = []
  if (manifest.worker !== undefined) {
    const worker = manifest.worker
    if (!isMapping(worker) || !Array.isArray(worker.modules)) throw new Error(`Invalid plugin Worker: ${manifest.id}`)
    const seen = new Set(paths)
    for (const id of [worker.entry, ...worker.modules]) {
      assertPath(id)
      if (!id.endsWith('.js') || seen.has(id)) throw new Error(`Invalid or duplicate plugin Worker resource: ${id}`)
      seen.add(id)
      workerScripts.push(id)
    }
  }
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
  return { manifest, paths, workerScripts }
}

/** 包内引用必须指向本包的物理条目，不能由包外的同名覆盖项补足。 */
export function assertPluginBundle(bundle: PluginResourceBundle): void {
  if (typeof bundle.enabled !== 'boolean')
    throw new Error(`Plugin ResourceBundle enabled must be a boolean: ${bundle.id}`)
  if (typeof bundle.title !== 'string' || bundle.title.trim() === '')
    throw new Error(`Plugin ResourceBundle title must be a non-empty string: ${bundle.id}`)
  assertPluginId(bundle.title)
  const { manifest, paths, workerScripts } = validatePluginManifest(bundle.manifest)
  if (manifest.id !== bundle.title || bundle.id !== `$:/plugins/${manifest.id}`)
    throw new Error(`Plugin Bundle identity does not match Manifest: ${bundle.id}`)
  const missing = new Set(paths)
  const missingScripts = new Set(workerScripts)
  for (const { id, content } of bundle.entries) {
    if (!id.startsWith(`${bundle.id}/`))
      throw new Error(`Plugin Bundle contains a resource outside its namespace: ${bundle.id}`)
    missing.delete(id)
    // classic Worker 入口由浏览器直接执行；私有模块由 Worker 内的 Loader 加载。
    if (
      content.mimeType === 'application/javascript' ||
      (id !== manifest.worker?.entry && content.mimeType === precompiledModuleMimeType)
    )
      missingScripts.delete(id)
  }
  if (missing.size) throw new Error(`Plugin Manifest resource is missing: ${missing.values().next().value}`)
  if (missingScripts.size)
    throw new Error(`Plugin Worker script is missing or not JavaScript: ${missingScripts.values().next().value}`)
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 构建选包及安装完整性只沿硬依赖遍历，即使可选包在候选目录里也不选入。 */
export function collectRequiredPlugins<T extends PluginIdentity>(
  available: readonly T[],
  roots: readonly string[]
): readonly T[] {
  return orderPlugins(available, roots, (plugin) => plugin.pluginDependencies)
}

/** 输入是最终启用集合，不自动补包。已启用的可选提供方与硬依赖一样先激活、后停止。 */
export function planPluginActivation<T extends PluginIdentity>(enabled: readonly T[]): readonly T[] {
  const ids = enabled.map(({ id }) => id)
  const active = new Set(ids)
  return orderPlugins(enabled, ids, (plugin) => [
    ...plugin.pluginDependencies,
    ...(plugin.optionalPluginDependencies ?? []).filter((id) => active.has(id))
  ])
}

function orderPlugins<T extends PluginIdentity>(
  manifests: readonly T[],
  roots: readonly string[],
  dependencies: (plugin: T) => readonly string[]
): readonly T[] {
  const byId = new Map<string, T>()
  for (const manifest of manifests) {
    if (byId.has(manifest.id)) throw new Error('Duplicate Plugin ID: ' + manifest.id)
    byId.set(manifest.id, manifest)
  }
  const completed = new Set<string>()
  const visiting = new Set<string>()
  const ordered: T[] = []
  const visit = (id: string) => {
    if (completed.has(id)) return
    if (visiting.has(id)) {
      const path = [...visiting]
      throw new Error('Plugin dependency cycle: ' + [...path.slice(path.indexOf(id)), id].join(' -> '))
    }
    const manifest = byId.get(id)
    if (!manifest) throw new Error('Plugin dependency is missing or disabled: ' + [...visiting, id].join(' -> '))
    visiting.add(id)
    for (const dependency of dependencies(manifest).toSorted()) visit(dependency)
    visiting.delete(id)
    completed.add(id)
    ordered.push(manifest)
  }
  for (const id of roots.toSorted()) visit(id)
  return ordered
}
