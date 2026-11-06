import type { ApplicationHost, IApplicationShell } from '../application/contracts.ts'
import type { StoreItem } from '../resources.ts'

/** 从 package.json 生成并随 Bundle 保存的插件资源声明。 */
export interface PluginManifest {
  id: string
  version: string
  entry: string
  html?: string
  /** 插件在 package.json liteWiki.importResolvers 声明的 resolver 名称；纯数据，非资源路径，语义对 Core 透明。 */
  importResolvers?: readonly string[]
  /** 插件在 package.json liteWiki.contentTypes 声明的内容类型编译 handler；module 指向 handler worker 模块，语义对 Core 透明。 */
  contentTypes?: readonly PluginContentType[]
  /** 插件在 package.json liteWiki.dependencyResolver 声明的预览依赖解析 worker 模块；语义对 Core 透明。 */
  dependencyResolver?: string
}

export interface PluginContentType {
  contentType: string
  module: string
}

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

/** resolver 名称不含 `:` 等分隔符，保证 `litewiki-resolver:<name>:<enc>` 的可逆解析。 */
export const previewImportResolverNamePattern = /^[a-z][a-z0-9-]*$/

/** contentType 使用 MIME 形态（`type/subtype`），小写字母与有限符号，保证可读且不含路径分隔符。 */
const previewContentTypePattern = /^[a-z]+\/[a-z0-9.+-]+$/

/** 校验 resolver 名称声明（构建期与 postMessage 边界的防御性检查）；非法即编程错误，直接抛错。 */
export function assertPreviewImportResolvers(names: readonly string[]): void {
  const seen = new Set<string>()
  for (const name of names) {
    if (typeof name !== 'string' || !previewImportResolverNamePattern.test(name)) {
      throw new Error(`Invalid preview import resolver name: ${String(name)}`)
    }
    if (seen.has(name)) throw new Error(`Duplicate preview import resolver name: ${name}`)
    seen.add(name)
  }
}

/** 校验内容类型声明（构建期与 postMessage 边界的防御性检查）；非法即编程错误，直接抛错。 */
export function assertPreviewContentTypes(entries: readonly { contentType: string }[]): void {
  const seen = new Set<string>()
  for (const entry of entries) {
    if (typeof entry?.contentType !== 'string' || !previewContentTypePattern.test(entry.contentType)) {
      throw new Error(`Invalid preview content type: ${String(entry?.contentType)}`)
    }
    if (seen.has(entry.contentType)) throw new Error(`Duplicate preview content type: ${entry.contentType}`)
    seen.add(entry.contentType)
  }
}

export function assertPluginManifest(value: unknown): asserts value is PluginManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Plugin Manifest must be an object.')
  const manifest = value as PluginManifest
  assertPluginId(manifest.id)
  if (typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error('Plugin Manifest version cannot be empty: ' + manifest.id)
  }
  const prefix = '$:/plugins/' + manifest.id + '/'
  const assertPath = (path: unknown) => {
    if (typeof path !== 'string' || !path.startsWith(prefix) || path.includes('/../') || path.includes('/./')) {
      throw new Error('Plugin Manifest resource is outside its namespace: ' + String(path))
    }
  }
  assertPath(manifest.entry)
  if (!/^index\.(?:js|ts|tsx)$/.test(manifest.entry.slice(prefix.length))) {
    throw new Error('Plugin Manifest entry must be index.js, index.ts or index.tsx: ' + manifest.id)
  }
  if (manifest.html !== undefined) assertPath(manifest.html)
  if (manifest.dependencyResolver !== undefined) assertPath(manifest.dependencyResolver)
  if (manifest.importResolvers !== undefined) {
    if (!Array.isArray(manifest.importResolvers)) {
      throw new Error('Plugin Manifest importResolvers must be an array: ' + manifest.id)
    }
    const resolverNames = new Set<string>()
    for (const name of manifest.importResolvers) {
      if (typeof name !== 'string' || !name.trim()) {
        throw new Error('Invalid Plugin Manifest import resolver: ' + manifest.id)
      }
      if (resolverNames.has(name)) {
        throw new Error('Duplicate Plugin Manifest import resolver: ' + manifest.id + '/' + name)
      }
      resolverNames.add(name)
    }
  }
  if (manifest.contentTypes !== undefined) {
    if (!Array.isArray(manifest.contentTypes)) {
      throw new Error('Plugin Manifest contentTypes must be an array: ' + manifest.id)
    }
    const contentTypes = new Set<string>()
    for (const contentType of manifest.contentTypes) {
      if (!contentType || typeof contentType !== 'object' || Array.isArray(contentType)) {
        throw new Error('Invalid Plugin Manifest content type entry: ' + manifest.id)
      }
      if (typeof contentType.contentType !== 'string' || !contentType.contentType.trim()) {
        throw new Error('Invalid Plugin Manifest content type: ' + manifest.id)
      }
      if (contentTypes.has(contentType.contentType)) {
        throw new Error('Duplicate Plugin Manifest content type: ' + manifest.id + '/' + contentType.contentType)
      }
      contentTypes.add(contentType.contentType)
      assertPath(contentType.module)
    }
  }
}

export function assertPluginHtmlDefinition(plugin: PluginHtmlDefinition): void {
  assertPluginId(plugin.id)
  if (typeof plugin.html !== 'function') {
    throw new Error('Plugin ' + plugin.id + ' HTML renderer must be a function.')
  }
}

/** Core 只接收自己的扩展和一个插件停止入口，不登记插件内部对象。 */
export interface PluginActivation {
  shell?: IApplicationShell

  dispose?(): void | Promise<void>
}

export interface PluginContext {
  readonly pluginId: string
  readonly signal: AbortSignal
  readonly application: ApplicationHost
}

export interface PluginModule {
  activate?(context: PluginContext): void | PluginActivation | Promise<void | PluginActivation>
}

export function definePlugin(module: PluginModule): PluginModule {
  return Object.freeze({ ...module })
}

/** 包装插件 HTML 渲染器；与 definePlugin 一样是纯描述入口，接入 Core 的校验和挂载发生在同步时。 */
export function definePluginHtml(render: PluginHtmlRenderer): PluginHtmlRenderer {
  if (typeof render !== 'function') throw new Error('Plugin HTML renderer must be a function.')
  return Object.freeze(render)
}
