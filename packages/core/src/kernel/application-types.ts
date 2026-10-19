import type { LiteWikiPlugin, PluginDependencyList, PluginHostAccess } from './plugin-types.ts'
import type { ResourceRecord } from './resources/index.ts'

/** 单一 HTML Resource Bundle 数据包。records 可以包含同一 id 的 bundled 和 document 记录。 */
export interface ResourceBundle {
  records: readonly ResourceRecord[]
  schemaVersion: 2
}

/** 构建产物中的插件元数据；用于校验运行时插件身份。 */
export interface ApplicationPluginManifest {
  /** 构建时解析到的 npm 依赖及其版本范围。 */
  dependencies?: Readonly<Record<string, string>>
  /** 浏览器加载的插件入口地址。 */
  entry: string
  /** 插件全局唯一 ID。 */
  id: string
  /** 插件注册前必须满足的 LiteWiki 插件依赖。 */
  requires?: PluginDependencyList
  /** Manifest 中记录的插件版本。 */
  version: string
}

/** 构建期插件定义中与运行时无关的应用元数据。 */
export interface ApplicationPluginDefinition {
  /** 插件需要随应用加载的静态资源。 */
  assets?: readonly Pick<ApplicationAssetManifest, 'kind' | 'path'>[]
  /** 插件全局唯一 ID。 */
  id: string
  /** 插件依赖的其他插件 ID。 */
  requires?: PluginDependencyList
  /** 是否作为应用 Shell 提供挂载入口。 */
  shell?: boolean
  /** 插件需要构建为独立 Classic Worker 产物的源码入口和 Bootstrap 源文件。路径相对于插件 src 目录。 */
  workers?: readonly ApplicationWorkerDefinition[]
  /** 插件版本。 */
  version: string
}

/** 插件声明的一项通用 Resource Worker 构建入口。 */
export interface ApplicationWorkerDefinition {
  /** Worker 启动前需要注入的插件源码文件路径。 */
  bootstrap?: readonly string[]
  /** Worker 源码入口文件路径。 */
  entry: string
  /** Worker 的浏览器实例名称。 */
  name: string
}

/** 同时满足构建期定义和运行时插件契约的插件模块。 */
export type ApplicationPluginModule = ApplicationPluginDefinition & LiteWikiPlugin

/** 应用需要加载的一项静态资源。 */
export interface ApplicationAssetManifest {
  /** 浏览器资源的加载方式。 */
  kind: 'classic-script' | 'stylesheet'
  /** 资源在应用产物中的地址。 */
  path: string
  /** 资源所属插件 ID。 */
  pluginId: string
}

/** 应用需要注册的一组 Locale 资源。 */
export interface ApplicationLocaleManifest {
  /** Locale 标识，例如 `zh-CN`。 */
  locale: string
  /** Locale bundle 所属命名空间。 */
  namespace: string
  /** Locale 数据在应用产物中的地址。 */
  path: string
  /** Locale bundle 所属插件 ID。 */
  pluginId: string
}

/** 应用 Shell 的加载入口。 */
export interface ApplicationShellManifest {
  /** Shell 入口模块地址。 */
  entry: string
  /** 提供该 Shell 的插件 ID。 */
  pluginId: string
}

/** 浏览器启动阶段使用的完整应用 Manifest。 */
export interface ApplicationManifest {
  /** 应用及插件的静态资源清单。 */
  assets: readonly ApplicationAssetManifest[]
  /** 应用及插件的 Locale 清单。 */
  locales: readonly ApplicationLocaleManifest[]
  /** 应用包含的插件清单。 */
  plugins: readonly ApplicationPluginManifest[]
  /** 当前 Manifest 格式版本。 */
  schemaVersion: 1
  /** 应用选择的 Shell。 */
  shell: ApplicationShellManifest
}

/** Shell 挂载时收到的最小宿主上下文。 */
export interface ApplicationShellContext {
  /** Shell 自行解释的挂载容器，例如 DOM 元素。 */
  container: unknown
  /** 当前应用的插件宿主。 */
  host: PluginHostAccess
}

/** 可作为 Shell 贡献注册到宿主的挂载实现。 */
export interface ApplicationShellContribution {
  /** 将 Shell 挂载到应用容器。 */
  mount(context: ApplicationShellContext): void | Promise<void>
}
