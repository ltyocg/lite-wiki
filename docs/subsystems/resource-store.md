# 资源 Store

Kernel 的 [`resources.ts`](../../packages/core/src/kernel/resources.ts) 定义资源 Store 和物理快照 `StoreItem[]`。应用读取的生效视图不能替代这个快照；快照在页面中的位置见 [HTML 产物](html-artifact.md)。

## 物理快照与资源地址

- 每项是顶层 `Resource` 或 `ResourceBundle`。Bundle 是资源容器，`entries` 只能是资源，不得嵌套 Bundle。Core 在 `ResourceStore.fromSnapshot(unknown)` 校验外部快照，并把缺省的资源 `fields` 补为 `{}`，不改动输入快照。
- `id` 是非空字符串，不能含换行或 NUL；普通资源地址的路径部分是不透明字符串。Bundle ID 全局唯一，不能与任何顶层或 Bundle 内的资源 ID 冲突。
- Core 只为下表三类 Bundle 定义平台契约。业务元数据放在 `fields`，不加到 Core 资源的顶层字段；文档、组件和样式的地址由 [Wiki Domain](../../plugins/wiki-domain/AGENTS.md#领域约定) 定义。

| Bundle 类型  | Bundle 根 ID                                                       | 平台资源保留前缀          |
| ------------ | ------------------------------------------------------------------ | ------------------------- |
| `core`       | `$:/core`                                                          | `$:/core/`                |
| `plugin`     | `$:/plugins/<plugin-id>`                                           | `$:/plugins/<plugin-id>/` |
| `dependency` | `$:/dependencies/<package-name>`；私有共享块使用 `$:/dependencies` | `$:/dependencies/`        |

`moduleAliases` 把公开模块说明符映射到同一 Bundle 内的条目 ID；同一个别名不能指向不同资源，也不能占用另一个资源的 ID。完整快照校验和普通写入都检查这些约束。依赖 Bundle 必须带别名表；共享块 Bundle 的表为空，只通过 `$:/dependencies/_chunks/` 下的资源 ID 被依赖入口引用。插件别名的来源见[插件系统](plugin-system.md#包与资源交付)。构建资源的分组由 [
`resource-bundles.ts`](../../tools/plugin-cli/src/build/resource-bundles.ts) 负责。

## 生效版本与写入

一个资源 ID 至多有一个只读版本（`readonly: true`）和一个可写版本（`false` 或缺省），位置可以不同。读优先返回可写版本。Bundle 根本身没有覆盖版本。

| 操作                                  | 可观察行为                                                                                                                  |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `getResource` / `listResources`       | 读取生效资源。列表按 ID 排序，可用 `prefix` 或 `resourceType` 过滤。                                                        |
| `getBundle` / `listBundles`           | 读取 Bundle；`entries` 保持 Bundle 中的数组顺序，按 ID 解析生效资源，即使覆盖项在 Bundle 之外。                             |
| `getResourceVersions` / `exportItems` | 前者读取单个 ID 的物理版本；后者保留全部物理条目及其位置，供持久化使用。                                                    |
| `writeResource`                       | 原位更新已有可写版本，否则新建顶层可写项；不覆盖原始只读条目。                                                              |
| `deleteResource`                      | 只删除可写版本；只有只读版本时拒绝删除。删除覆盖后，如果只读版本存在，它会重新生效。                                        |
| Bundle 写入与删除                     | `writeBundle` 不得替换只读 Bundle；增删成员要求 Bundle 可写，新增成员不得与现有可写资源重名。只有空的可写 Bundle 可以删除。 |

Store 在建立索引时把插件 Bundle 交给 [Manifest 校验](../../packages/core/src/kernel/plugin-manifest.ts)，由它检查插件身份、命名空间、各入口及 Worker 脚本。声明的资源必须在本包的物理条目中存在，不能由包外的同名覆盖项补足。快照加载、普通写入和包管理操作共用此校验。

插件的整包安装和卸载使用[包管理接口](plugin-system.md#运行时安装与卸载)，不使用普通 Bundle 写入与删除；而[应用的启用状态](plugin-system.md#插件激活与停用)可以单独修改，不影响包内容的只读约束。

`applyChanges` 将资源写入、删除和 Bundle 写入合在一次提交。每项按提交前的状态解释，不能重复操作同一 ID，也不能同时替换某个 Bundle 又直接编辑其内部的可写条目。整批校验失败时不改变快照、修订号和订阅；成功且有变化时，通知一次，订阅者看到的是完整结果。

读和导出返回副本，改副本不会写回 Store。`subscribe(listener, { signal })` 在提交后通知 `{ changes, bundleIds }`；可用信号退订，已中止的信号不会建立订阅。`changes` 按 ID 提供可选的 `previous` 和 `next` 生效资源；撤销覆盖表现为从可写版本变为只读版本。`bundleIds` 标识 Bundle 变化，不能只用 `changes` 判断别名等
Bundle 元数据是否变化；物理 Bundle 内被覆盖的记录变化也通过 `bundleIds` 通知。

`ResourceStore.revision` 从 `0` 开始，每次发出变更通知前递增，适合作为缓存生效视图的键；修订号不随快照持久化。

## 内容编码

`content.data` 始终是字符串。[`isTextMimeType`](../../packages/runtime/src/bridge.ts) 判定哪些 MIME 直接存文本；二进制产物以 Base64 写入，见[随应用发布的资产收集](../../scripts/lib/application-content.ts)。如何把文本、JSON 或样式作为模块读取见[模块运行时](module-runtime.md#寻址与导入)。

资源版本、Bundle 校验与写入隔离见 [Store 契约测试](../../packages/core/src/kernel/resources.test.ts)。
