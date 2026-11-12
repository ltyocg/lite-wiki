# packages/core

Kernel 契约、Platform 实现、应用入口和预览编译底座——编译协议、编译核心（contentType 分发、依赖图与循环检测、LRU 缓存、导入白名单、诊断协议）、Worker 调度与热重启。编译 Worker 是 Core 自带资源（`$:/core/preview/worker.js` 与 `$:/core/preview/compiler.js`），由应用构建按固定入口生成，不经插件声明；模块 Worker 协议（
`preview/module-worker.ts`：主线程 `createRuntimeModuleWorker`、Worker 侧 `ModuleReadiness`）属于 Core，目录和加载器仍取自 Runtime。

## 边界

- Core Kernel 不依赖 Core Platform、插件、React 或 Node。
- Core 的预览编译底座不依赖插件与 React：领域寻址规则（实体池、`$:/components/` 解析）经依赖解析模块注入，宿主桥接说明符（react、用户 API）经 hostModules 数据放行。
- Boot 不依赖 Core，双方只通过 Runtime Bridge 解耦；Core 使用自己的资源契约解析原始快照。
- `@lite-wiki/core` 是唯一 Core 包，不能根据 npm scope 判断插件身份。
- Core 只认识平台自身的 `core`/`plugin`/`dependency` 三种 bundleType，不定义内容 Bundle；`$:/components/` 等领域前缀由 Wiki Domain 解释，Core 不解释。

## 设计要点

- contentType → handler 映射、importResolvers、dependencyResolver 均在每次编译时从插件 manifest 收集；Core 只做结构校验（命名 pattern 与跨插件重名由应用组装构建校验），第三方插件注册不需要改组合根。
- Core 插件规范只描述 Core 实际消费的扩展（例如 Shell、HTML）与启动/停止通知；插件自己的服务、命令、事件不进入 Core 服务容器或领域注册表。Core 只通知停止并调用插件的 dispose，不为自定义对象登记档案或推导服务就绪依赖。
- 资源模型：每个 ResourceId 最多一个 `original` 和一个 `shadow`，effective 固定为 `shadow ?? original`；`editable` 只表达 original 是否可直接修改，不表达资源来源；业务元数据放在 fields 中。
- 插件 `id` 是全局唯一身份，也是 `$:/plugins/<plugin-id>/...` 的资源前缀；构建期和运行时都必须拒绝非法或重复 ID（npm 包名格式，最长 214 字符）。
