/** ID 同时是编译产物的 Runtime 资源地址；Core 不解释其路径的领域含义。 */
export type ContentModuleReference = Readonly<{ provider: string; id: string }>

export type ContentModuleSourceRequest = Readonly<{
  kind: 'module'
  specifier: string
  /** 入口请求没有导入方，此时 specifier 是调用方选定的入口 ID。 */
  importer?: ContentModuleReference
  attributes: Readonly<Record<string, string>>
}>

export type ContentModuleRequest =
  | ContentModuleSourceRequest
  | Readonly<{ kind: 'compiler'; contentType: string; path: string }>

export type ContentModule = Readonly<{
  id: string
  contentType: string
  source: string
  path?: string
  title?: string
}>

export type ContentModuleCompileOptions = Readonly<{
  contentType: string
  path: string
  purpose: 'entity' | 'preview'
  title: string
}>

export type ContentModuleCompiler = (source: string, options: ContentModuleCompileOptions) => string | Promise<string>

/** 同一个入口提供模块源码或按内容类型和路径选择编译函数；返回 null 表示不处理。 */
export type PluginContentModules<Snapshot = unknown> = (
  request: ContentModuleRequest,
  snapshot: Snapshot
) => ContentModule | ContentModuleCompiler | null

/**
 * 声明内容模块提供者。响应 `kind: 'compiler'` 并返回编译函数时，行为不变应复用同一函数引用以命中转译缓存；
 * 行为改变时应返回不同的函数引用，避免复用旧产物。
 */
export function definePluginContentModules<Snapshot>(
  provide: PluginContentModules<Snapshot>
): PluginContentModules<Snapshot> {
  assertPluginContentModules(provide)
  return Object.freeze(provide)
}

export function assertPluginContentModules(value: unknown, provider?: string): asserts value is PluginContentModules {
  if (typeof value !== 'function')
    throw new Error(`Content module provider must default export a function${provider ? ` (${provider})` : ''}`)
}
