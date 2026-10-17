// Kernel 的公开入口只暴露插件运行时真正需要的稳定契约；宿主实现、构建协议和持久化细节留在内部模块或专用入口。

// 插件生命周期、能力、贡献、诊断和事件相关契约。
export type {
  Capability,
  Diagnostic,
  DiagnosticSeverity,
  LiteWikiPlugin,
  PluginContext,
  PluginDependencyList,
  PluginHostAccess,
} from './plugin-types.ts'
export { defineCapability } from './plugin-types.ts'

// ResourceId、Resource Store 和资源引用解析契约。
export * from './resources/index.ts'

// 应用插件和 Shell 运行时契约。
export type {
  ApplicationPluginModule,
  ApplicationShellContext,
  ApplicationShellContribution,
} from './application-types.ts'

// 插件运行时使用的类型化 capability token。
export { localizationCapability, resourceStoreCapability, systemMainPath } from './application.ts'

// 跨动态模块和插件共享对象的类型化 registry；动态 wrapper 只依赖其稳定桥接协议。
export {
  createSharedObjectRegistry,
  defineSharedObjectKey,
  getGlobalSharedObjectRegistry,
  getOrCreateGlobalSharedObjectRegistry,
  installGlobalSharedObjectRegistry,
  sharedObjectRegistryCapability,
  sharedObjectRegistryGlobalSymbolDescription,
  type SharedObjectKey,
  type SharedObjectRegistry,
} from './shared-objects.ts'
