# lite-wiki 微内核精简实施方案

**状态：待实施。** 本文是基于 `ae1d323` 的工程任务单，不是现行接口规范。实施期间按提交勾选任务；每次契约变更随代码更新对应参考页，完成后撤下任务单。当前行为以[架构总览](docs/architecture.md)和[子系统参考](docs/subsystems/README.md)为准。

## 1. 决策与交付范围

**先让内核可以独立运行，再让不用预览的应用可以不交付预览，最后单独决定是否改变模块执行格式。** 本轮不以减少文件数或源码行数验收。判断成功的依据是：内核在无 DOM、无应用宿主的环境下可测试；最小 HTML 物理上不含预览引擎或 Worker；默认 Wiki 的启动、编辑、导出、重开和插件生命周期不退化。

| 交付               | 必须完成的结果                                                        | 不计入该交付的工作                                     |
| ------------------ | --------------------------------------------------------------------- | ------------------------------------------------------ |
| A：内核边界，M0–M2 | 建立基线和依赖检查；拆开 Kernel、浏览器宿主、插件包管理；保留原子提交 | 不承诺仅靠移动文件缩小 HTML                            |
| B：能力裁剪，M3–M5 | 按消费者交付 Preview；缩小宿主接口；隔离在线快照协议                  | 不移除默认 Wiki 的内容编译、国际化或离线导出           |
| C：发布验收，M6    | 通过产物、浏览器、服务端和架构检查，记录复测差值                      | 不把编译器实验作为 A、B 的前置条件                     |
| R：独立技术验证    | 证明预转换模块能否替代冷启动时的 Sucrase 转换，给出继续或停止结论     | 未通过验证前不修改发布格式，不承诺节省整个编译器的大小 |

**不做**：通用 IoC 容器、字符串服务注册表、统一的无类型扩展字典、将所有平台服务改写成插件、一次性拆分多个 workspace 包、为了减小体积移除热更新或源码编辑。保留明确的插件依赖、公开子路径及现有启动门禁机制。

## 2. 基线与可复现测量

基准来自同一工作区使用 [buildLiteWiki](scripts/lib/build-lite-wiki.ts) 的两次构建。最小组合只有 `minimal-ui`，不含 `loading` 和 `noscript`。单位为字节，未压缩；这是交付体积，不是耗时、内存占用或启动时执行的代码量。

| 指标                   |  默认组合 | 仅 `minimal-ui` | 计量口径                       |
| ---------------------- | --------: | --------------: | ------------------------------ |
| 最终 HTML              | 1,560,411 |         428,199 | 文件总字节数                   |
| Boot（含内联 Runtime） |    27,537 |          27,537 | bootstrap 模块脚本文本         |
| Runtime Compiler       |   204,204 |         204,204 | `$:/core/platform/compiler.js` |
| Preview                |    50,951 |          50,951 | `$:/core/preview/` 下全部资源  |
| 其余 Core              |    52,071 |          52,071 | 不含上面两类的 `$:/core/` 资源 |
| 插件                   |   146,252 |           1,197 | `$:/plugins/` 资源             |
| 共享依赖               | 1,007,950 |          84,132 | `$:/dependencies/` 资源        |

资源体积按 `Buffer.byteLength(content.data, 'utf8')` 计算，展开物理 Bundle，保留只读版本和覆盖项，不把别名重复计数。资源小计不含 JSON 转义、元数据、HTML 外壳及未列出的内容资源。发布前使用相同的锁文件、构建参数和内容集复测；记录提交号、Node、pnpm 版本与差值。内容变化时另报平台资源差值，不把图片或正文变化算作优化。

### 两条必须分开的路径

- **执行成本**：[Runtime 导入](packages/runtime/src/index.ts)在执行 Core 前保证 Runtime Compiler 已就绪；它不仅处理 TS/JSX，还处理模块导入导出。当前不能直接删除 [Sucrase 适配器](packages/core/src/platform/compiler.ts)。
- **交付成本**：[Core 总入口](packages/core/src/index.ts)转发预览引擎，[构建器](scripts/lib/build-lite-wiki.ts)又固定生成 Worker 与编译器。即使 [Minimal UI](plugins/minimal-ui/src/ui.ts) 从未创建 Worker，仍携带整组预览资源。M3 消除该固定成本，不把它描述为已经节省的启动时间。

## 3. 目标边界

以下实线表示允许的静态依赖，虚线表示运行时调用。`main.ts` 是组装浏览器应用的入口，不是 Kernel。先在 `packages/core/src` 内分层，现有包名不变。

```mermaid
flowchart TD
    B[Boot 引导器] --> R[Runtime]
    B -. 通过 Loader 启动 .-> M[main.ts 组合入口]
    M --> A[Application 浏览器宿主]
    A --> P[Platform 平台服务]
    A --> K[Kernel 资源和生命周期]
    P --> K
    K --> R
    A --> R
    P --> R
    W[Wiki UI] --> V[可选 Preview 子路径]
    V --> K
    V --> R
    W --> C[公开应用契约]
    U[Minimal UI] --> C
    A --> C
    C --> K
```

| 边界                      | 拥有的职责                                                                                   | 禁止依赖或行为                                                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Boot 引导器               | 读取嵌入快照，等候选定的快照源，展开 Bundle，建立目录、Loader 和桥接，调用入口并报告启动失败 | 不依赖 Core、业务插件；通用流程不解析 HTTP、ETag 或具体 Wiki 地址                                       |
| Runtime                   | 模块寻址、执行、缓存、作用域、热更新机制和初始化桥接                                         | 不解析插件身份、应用快照或 UI 策略；不引入 React                                                        |
| `core/src/kernel/`        | 资源与快照不变量、插件身份与依赖规划、激活和停止、取消、回滚、诊断                           | 不导入 Application、Platform、Preview、Core 总入口、DOM 实现、i18next、Sucrase 或插件，类型依赖也不例外 |
| `core/src/platform/`      | HTML 序列化、样式、国际化实现、包安装策略和编译适配                                          | 不读取 Application 的全局状态；由宿主显式传入 Store、Document 和生命周期信号                            |
| `core/src/application/`   | 门禁、主界面选择、会话、保存提示、导出改写、Ready 和热重启策略                               | 不依赖任何具体 UI，不按 Wiki 文档类型分支                                                               |
| `@lite-wiki/core/preview` | 可选的主线程 Engine、Worker 协议、内容编译与诊断                                             | 不由 Core 总入口转发；不引入 Wiki UI；无消费者时不交付实现                                              |
| 插件                      | 业务领域、渲染框架、具体编译器、加密、加载遮罩等                                             | 只消费公开入口，不能深导入平台源码或依赖目录布局                                                        |

### 启动顺序与失败边界

```mermaid
sequenceDiagram
    participant B as Boot
    participant S as 快照源
    participant R as Runtime
    participant A as Application
    participant K as Kernel
    participant U as UI 插件
    B->>S: 提供内嵌快照
    S-->>B: 完整启动快照或失败
    B->>R: 建目录、发布桥接、导入 main
    B->>A: startApplication
    A->>K: 校验快照、规划启用组合
    A->>A: 初始化本地化、执行门禁、确定 UI
    A->>A: 连接热更新、加载静态 HTML 定义、建立持久化
    A->>K: 注册并按依赖顺序激活插件
    K-->>A: 全部激活成功
    A->>U: 导入 UI 并等待 mount
    U-->>A: mount 完成
    A->>A: 检查取消、flush、发布 Ready
    Note over A,U: Ready 不以正文编译完成为条件
    opt 页面需要编译
        U->>U: 经独立预览入口按需创建 Worker 并渲染
    end
```

图中末段表示独立的内容加载流程，不要求 React 首次提交或页面请求发生在 Ready 之后。禁止新增“Ready 等待正文”的依赖。快照源失败不得进入 Core；门禁失败不得激活插件；取消或挂载失败不得发布 Ready；停止时先中止本轮订阅，再按依赖逆序清理。热更新复用同一 UI 会话，但不能复用已终止的挂载信号。

## 4. 工作分解与合并顺序

**主线：M0 → M1 → M2 → M3 → M4 → M5 → M6。** M5 可在 M0 后独立开发，等 M4 的宿主接口稳定后做集成验收。R 只依赖 M0 的度量方法，不能阻塞主线。每个阶段结束时主分支必须可构建、可运行；接口和所有调用方在同一改动中切换。

### M0 · 固化基线和测试入口

- [ ] 在 [HTML 输出测试](scripts/html-output.test.ts) 与[真实产物测试](scripts/built-runtime.test.ts)复用现有构建工具，增加仅 `minimal-ui` 和默认应用两组产物检查。使用独立输出名，串行执行，结束时只清理本用例创建的文件。
- [ ] 测量函数只读 HTML：用 JSDOM 取 `script[data-lite-wiki="bootstrap"]` 与 `script[data-lite-wiki="store"]`，解析数组、展开条目，统计字节、资源 ID、别名及插件清单。测试还要能报告某一资源由哪个入口引入。不要把当前 Preview 必然存在写成永久断言。
- [ ] 在[架构边界测试](scripts/architecture-boundaries.test.ts)增加按解析后实际文件检查的能力，覆盖相对路径、包子路径、再导出、类型导入和字面量动态导入；以虚拟反例证明间接通过总入口回流也会失败。M1 开始对新内核目录强制执行，不维护旧违规白名单。
- [ ] 在 [Core 启动测试](packages/core/src/main.test.ts)固定门禁、UI 选择、持久化、激活、挂载、Ready 和异常清理的可观察顺序；基线记录不改变应用行为。

**完成条件**：两组产物能复测；能区分“打包了 Worker”和“启动了 Worker”；新增测试在当前实现下通过。基准值若不同，先记录差异来源再开始 M1。

### M1 · 提取可独立运行的 Kernel

- [ ] 从[资源实现](packages/core/src/resources.ts)提取资源模型、物理快照校验、版本选择、批量提交与通知；从 [Manifest](packages/core/src/plugins/manifest.ts) 提取插件身份、依赖图和结构校验。一次移动一个职责，使用相对导入，Core 公开入口直接指向新定义，不在旧路径保留转发文件。
- [ ] 将 [PluginHost](packages/core/src/plugins/host.ts) 的排序、串行激活、取消、清理和诊断移到内核。内核的注册项只接收身份、依赖和可选的启动回调。回调获得 `pluginId`、`signal`、`onDispose`；应用层闭包负责导入入口、验证模块、注入 `application` 与该插件的 `gateResult`，并等待 `activate`。没有入口的插件仍参与排序。
- [ ] 将 `PluginGateContext`、带 `ApplicationHost` 的插件上下文、HTML 渲染器类型、UI 候选规划及 `transformSavedHtml` 的实际注册表留在应用或平台层。导出改写按激活顺序串行执行，随该次激活清理，不改变内存快照。内核不以 `import type` 反向引用宿主。
- [ ] 解开 [localization.ts](packages/core/src/platform/i18n/localization.ts) 对应用运行时上下文的读取：由 [main.ts](packages/core/src/main.ts) 提供当前 Store、目标文档、语言输入与信号。UI 选择、提示和错误 Web Component 留在应用层。组合入口保留生命周期编排，不负责操作具体 DOM 的细节。
- [ ] 校验内核可从 Node 测试独立导入，不需要 `document`、Runtime 全局启动快照、Worker、i18next 初始化或 React。边界测试同时检查内核类型图和运行图；构建图只计运行时依赖。

**完成条件**：纯内核用伪启动回调即可跑通依赖排序、无入口、激活失败、异步取消、逆序清理和重复停止。真实插件在加密解锁、多 UI 选择、导出改写与热重启用例中行为相同。M1 提取资源实现时把尚未迁出的安装策略留在内核外，M2 完成其公开接口切换。

### M2 · 把插件包管理从 ResourceStore 分离

目标是让 `ResourceStore` 保持唯一的原子提交点，让包管理器负责判断应当提交什么。先将策略提取为纯函数，再切换接口；不增加另一套可写 Store。

| 现有入口                                 | 目标调用                              | 责任                                                                 |
| ---------------------------------------- | ------------------------------------- | -------------------------------------------------------------------- |
| `store.installPlugin(snapshot, options)` | `packages.install(snapshot, options)` | 校验独立包、硬依赖、精确版本和别名，合并兼容入口与共享块             |
| `store.removePlugin(id)`                 | `packages.remove(id)`                 | 检查所有已安装的反向依赖，清除插件资源、覆盖及相关别名，保留共享依赖 |
| `store.setPluginsEnabled(ids, enabled)`  | `packages.setEnabled(ids, enabled)`   | 一次计算整组启用状态，校验最终依赖图，不改包内容                     |

- [ ] 通过 Core 的 `createPluginPackageManager(store)` 创建上表中的 `packages`。调用方显式依赖该工厂，不在每个插件的 `ApplicationHost` 上再挂一份管理器。更新主界面选择、[插件独立安装测试](scripts/plugin-cli.test.ts)、[应用热更新测试](scripts/application-hot-update.test.ts)和文档中的所有旧调用。
- [ ] 使用包内受限的同步提交能力：读取当前**物理**快照，构造候选集合，检查身份、资源范围、依赖和别名，再由 Store 统一校验并提交一次。不公开替换整个 Store 的接口，不允许修改内部原对象，不以生效视图重建物理快照，不在读与提交之间 `await`。
- [ ] 保留普通写入的只读约束；包管理操作只能变更其有权处理的 Bundle、覆盖项及启用元数据。资源结构和引用完整性不能只靠安装器检查。普通 `applyChanges` 不是整包安装的替代品。
- [ ] 覆盖兼容包复用、同版增加入口、版本冲突、缺块、别名冲突、禁用依赖、删除被禁用插件引用的提供方、移除覆盖项、重复设置无变化。失败前后逐项对比 `exportItems()`、`revision`、订阅次数和 Loader 目录。

**完成条件**：失败和无变化均为零通知、零修订增长；成功变更只增长一次修订并通知一次，订阅者看到完整结果，宿主不会因一次操作重复重启。Store 不再导入安装策略或调用激活规划器。

### M3 · 让 Preview 可以从产物中彻底移除

**选择独立公开子路径 `@lite-wiki/core/preview`，暂不新建 workspace 包。** 这样可以复用 Core 资源归属、内部只读访问和现有模块别名机制，不必向第三方开放 [Store 内部访问](packages/core/src/store-internal.ts)。只有出现第二种独立分发需求时再评估拆包。

1. **分开契约与实现。** 保留提供者入口 `@lite-wiki/core/content-modules`，让轻量类型和声明函数不依赖 Engine。将其源文件移出预览实现目录并更新 [Core exports](packages/core/package.json)。从 Core 总入口删除 Engine、预览错误类及预览专属类型的转发；[Wiki UI 页面加载器](plugins/wiki-ui/src/ui/preview.ts)、测试和其他消费者改从新子路径导入。提供者与 Engine 不互相导入宿主实现。
2. **由消费者决定交付。** 在 [浏览器图收集](tools/plugin-cli/src/build/collect.ts)完成后，以解析后的预览公开入口是否出现在运行图为唯一判据，得到 `needsPreview`。静态导入、再导出、字面量动态导入计入；纯类型引用不计入。不能依赖插件目录名、`wiki-domain` 是否存在、某个 UI 是否已被选中或 `manifest.contentModules` 是否存在。无法静态识别的可选入口以构建错误处理，不扫描任意字符串猜测依赖。
3. **统一控制构建。** 在[应用构建](scripts/lib/build-lite-wiki.ts)中让同一判据控制 Worker/Compiler 入口、依赖校验、产物生成和写入 Bundle。关闭时不发起两次独立构建，不生成占位资源，不留无效别名；[别名收集](tools/plugin-cli/src/build/resource-bundles.ts)只发布已交付入口。预览专属翻译随能力收集，避免按整个 Core 目录扫描再次带入。
4. **保留提供者契约。** 已选插件声明的 `contentModules` 入口仍须真实存在，不能因为没有消费者就删除 Manifest 引用的资源。提供者自身、其依赖与 Preview Engine 是三种不同成本。`tiddlywiki-ui` 携带 Wiki Domain，但不因此携带 Engine。多 UI 应用只要有一个可选 UI 消费预览，就必须交付完整能力。
5. **处理独立安装。** [独立构建器](tools/plugin-cli/src/plugin-build.ts)与应用构建复用同一模块请求分析，为插件生成实际依赖的可选 Core 公开入口清单，建议名为 `requiredCoreExports`。只记录真实值导入，用公开说明符，不写源码路径；无需求时不生成。验证 Manifest 的字段形状、去重和公开路径，安装前检查宿主别名及其实际目标资源。缺失时拒绝整个安装，报出插件和所缺入口，并提示使用包含该能力的应用组合重新构建。即使安装时未启用也不能留下必然无法运行的插件。第三方包不携带第二份 Core 实现。
6. **验证真实路径。** 更新 [Worker 测试](packages/core/src/preview/engine.test.ts)、[构建产物测试](scripts/built-runtime.test.ts)、[质量矩阵](scripts/quality-matrix.test.ts)及插件 CLI 用例。保留 Worker 的独立 Loader、可达依赖裁剪、请求取消、缓存失效、页面作用域关闭和主线程 React 复用。

**完成条件**：仅 Minimal UI 的 HTML 中，Engine、预览编译器、Worker、预览专属别名和悬空引用均为零；同基准下目标至少减少 **40 KiB**，即不超过 **387,239 字节**。体积是复核线，若未达标必须列出新增字节来源并审查，不得通过删能力凑数。默认 Wiki 的首篇 MDX、带依赖的 TSX 组件、CSS Module、预览配置与编译诊断正常；只读纯文本不启动 Worker。缺能力的独立安装原子失败。

### M4 · 收窄公开宿主能力

- [ ] 清点 [ApplicationHost](packages/core/src/application/contracts.ts) 的生产调用和测试替身。移除未被当前插件使用的 `application.compiler` 及宿主构造时的读取，不删除 Runtime 内部编译器。插件中需要编译的内容继续走正式编译入口。
- [ ] 依据真实调用为 `application.moduleLoader` 提供窄接口，当前主用途是创建预览子作用域。子作用域允许导入和关闭，不向消费方暴露根 Loader 的 `close`、`update` 等宿主管理操作。用实际适配对象而不只是类型断言。此举只收敛 API，不声称实现插件隔离。
- [ ] `localization` 公开项目定义的翻译、当前语言、切换语言、固定命名空间翻译与语言变更订阅能力，i18next 留在平台实现。同步切换 [React hooks](plugins/react/src/hooks.ts)、Minimal UI、TiddlyWiki UI、Wiki UI、加密门禁和测试替身；验证计数插值、命名空间、语言切换、取消订阅与页面 `lang` 同步。
- [ ] `document`、`saveHtml` 和 `onReady` 保留在浏览器宿主。统一入口只转发有意公开的 API。检查插件脚手架、独立构建 fixture、模块别名和示例；不保留旧 API、双导出或双读逻辑。

**完成条件**：公开宿主类型不引用 i18next 或完整根 Loader；插件不依赖平台私有实现；应用停止、重挂载和语言切换不泄漏监听器。默认构建继续交付 i18next，因为当前最小 UI 和门禁确实使用本地化。

### M5 · 从通用 Boot 隔离自托管快照协议

- [ ] 将 [Boot](packages/boot/src/index.ts) 拆成薄组合入口、通用引导函数和包内快照源适配器。由入口选择一个快照源并注入引导函数；只传递原始输入和所需环境，不引入插件注册器或依赖 Core。单文件源直接返回内嵌快照；自托管源独占标记识别、请求地址、超时、强 ETag 校验与合并规则。
- [ ] 保持 `读取内嵌快照 → 等候在线快照 → 展开所有 Bundle → 建立唯一目录 → 发布桥接 → 导入 Core`。不把网络读取移到 `activate`，不先建半份目录再通过一次热更新修正。应用热重启继续使用当前内存 Store，不重新请求并覆盖未保存内容。
- [ ] 与 [Node 页面组装](apps/server/src/wiki-html.ts)、[在线保存](plugins/wiki-ui/src/ui/server-save.ts)及 [HTML 导出](packages/core/src/platform/html.ts)核对协议。服务端仍只提供受支持的可编辑内容，系统和插件来自构建；只有 HTTP(S) 且存在标记时请求。保存使用最新 ETag，离线导出删除连接标记。
- [ ] 补无标记、`file:`、成功、超时、异常状态码、弱或缺失 ETag、非法快照用例。失败时不发布桥接、不导入 Core、不退回种子内容。确认离线重开没有网络请求，Boot 不引入平台依赖。

**完成条件**：通用引导函数不含 `/api/v1/wiki`、`fetch`、`ETag` 或服务器标记判断；协议只在专属适配器及协议对端。此阶段隔离职责，不宣称从 HTML 裁掉适配器。若要进一步减重，应单独评估由服务端组装在线专用入口及导出时恢复离线入口的成本。

### M6 · 集成、发布与收尾

- [ ] 执行第 5 节全部检查；将相同组合的体积、资源差异、测试结果和手工验收记录附在变更说明中。关键回归未解决不得合并。
- [ ] 检查入口变更涉及的仓库插件、独立打包、示例和使用方，给出需一同重新打包的清单。旧文件保持其自带代码，不承诺将旧插件包直接装入新宿主；不自动改写用户 HTML、内容或数据库。
- [ ] 逐项核对[架构总览](docs/architecture.md)、[插件系统](docs/subsystems/plugin-system.md)、[资源 Store](docs/subsystems/resource-store.md)、[预览](docs/subsystems/preview.md)、[模块运行时](docs/subsystems/module-runtime.md)、[自托管](docs/subsystems/self-hosted.md)和[测试约定](docs/testing.md)。只在责任页写最终行为，修复移动文件的入链；更新受影响目录的 `AGENTS.md`。
- [ ] 确认临时度量产物未入库，去掉过渡导出、旧实现和临时跳过的测试。实施记录留在提交或评审中，不把本任务单当成第二份架构规范。

## 5. 验证矩阵与执行命令

| 场景             | 必须观察到的结果                                                                          | 主要验证入口                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 内核独立运行     | 无浏览器全局即可使用 Store、规划依赖、激活与停止；注入反向依赖时测试失败                  | 内核共置测试、[边界测试](scripts/architecture-boundaries.test.ts)                                 |
| `minimal-ui`     | 只启用最小 UI，不交付预览实现、Wiki Domain、MDX、React、CSS Modules；显示插件列表         | [HTML 输出](scripts/html-output.test.ts)、[真实产物](scripts/built-runtime.test.ts)               |
| `tiddlywiki-ui`  | 能读文档；提供者入口有效，不因为有提供者就带入 Engine                                     | 真实产物、浏览器手工验证                                                                          |
| 默认 Wiki        | 显示首篇内容，编辑、预览、应用、导出、离线重开内容一致；编译失败可修复                    | [质量矩阵](scripts/quality-matrix.test.ts)、真实产物                                              |
| 多 UI 与加密     | 先解锁再选 UI；取消不触发 Ready；未选 UI 禁用但保留资源；导出保持选择和密文，重开仍需解锁 | [加密测试](scripts/encryption.test.ts)、真实产物                                                  |
| 插件包           | 兼容包安装成功；缺预览入口、版本冲突、依赖损坏时零副作用；卸载不误删共享资源              | [插件 CLI](scripts/plugin-cli.test.ts)、[热更新](scripts/application-hot-update.test.ts)          |
| 源码模式与热更新 | 编译目标、全源码和部分源码均能挂载；更新时旧订阅释放，同 UI 会话复用；失败后可重试        | [Runtime 测试](packages/runtime/src/index.test.ts)、应用热更新                                    |
| 自托管           | 启动仅请求一次，版本冲突不覆盖内容，失败不回退；导出离线重开无服务器连接                  | [HTTP 测试](apps/server/src/http.test.ts)、[保存测试](plugins/wiki-ui/src/ui/server-save.test.ts) |

以下命令在仓库根目录的 PowerShell 7 中执行。先运行相关子集定位问题，再按[验证矩阵](docs/testing.md)完成全量检查。构建和读写 `dist/` 的集成用例串行执行；输出名如已被使用，换用本轮唯一名称。

```powershell
pnpm test scripts/architecture-boundaries.test.ts scripts/built-runtime.test.ts scripts/application-hot-update.test.ts
pnpm test scripts/plugin-cli.test.ts scripts/encryption.test.ts apps/server/src/http.test.ts
pnpm typecheck
pnpm test
pnpm lint
pnpm build
pnpm build --plugins minimal-ui --output check-minimal.html
pnpm build --plugins tiddlywiki-ui --output check-reader.html
pnpm build --plugins "wiki-ui,minimal-ui,loading" --output check-choice.html
pnpm build --source-plugins wiki-ui --output check-source-ui.html
pnpm build --source --output check-source-all.html
```

加密组合按[加密构建指南](docs/cookbook/building-an-html.md#3-构建加密的-html)在临时会话中设置测试口令，将插件组合设为 `loading,noscript,wiki-ui,minimal-ui,encryption`，不要把口令写入命令历史或仓库。自托管按[自托管指南](docs/cookbook/self-hosting.md)使用临时数据库，不在真实 Wiki 上做冲突或重开实验。最后对本轮变更文件执行 `pnpm fmt --check` 并运行 `git diff --check`。

### 验收记录模板

| 提交与环境 | 组合           | HTML 字节及差值 | Preview 实现资源数 | 首次 Worker 创建时机 | 功能用例与异常 | 结论   |
| ---------- | -------------- | --------------: | -----------------: | -------------------- | -------------- | ------ |
| 待填       | Minimal UI     |            待测 |             目标 0 | 不应创建             | 待测           | 待验收 |
| 待填       | 默认 Wiki      |            待测 |           记录清单 | 首次需要编译时       | 待测           | 待验收 |
| 待填       | 多 UI / 自托管 |            待测 |       按消费者判断 | 按选中页面判断       | 待测           | 待验收 |

## 6. 风险、停止条件与回退

| 风险                         | 停止条件                                                | 处理方式                                                            |
| ---------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------- |
| 移动文件改变 `$:/core/` 地址 | 真实产物找不到入口、模块别名指向不存在的资源            | 同步修改映射、构建和使用方，检查别名与模块闭包；不增加旧地址兼容层  |
| 生命周期拆分破坏顺序         | 门禁前出现 UI、重复激活、停止后发布 Ready、清理未完成   | 停止后续拆分，复现故障并回退该组生命周期改动，保留失败用例          |
| 安装策略脱离提交边界         | 失败仍修改快照、订阅者看见中间态、热重启多次            | 不发布管理器；将策略和原子提交调用方整组回退，不双写                |
| 裁剪改变插件可安装性         | 独立插件能装入但到使用时才发现缺入口                    | 阻断 M3；先补齐独立包需求分析、安装前校验和实际产物验证             |
| 在线快照与内存不同步         | 重启覆盖编辑、缺 ETag 仍启动、离线导出保留在线标记      | 回退 M5 的入口与适配器整体变更；沿用已验收的发布产物，不修改 SQLite |
| 体积下降但功能缺失           | 默认 Wiki、源码目标、加密、安装或热更新任一关键路径失败 | 功能门槛优先，恢复上一份通过全部验收的构建，记录具体失败组合        |

每个合并单元保留可重现的提交与对应构建记录。需要撤回已合并变更时，按依赖逆序撤回受影响的提交，连同公开 API、调用方、测试与契约一起撤回。发布回退使用已验证的整份应用产物；不覆盖用户导出的 HTML，不重置数据库，不要求用户用新代码迁移旧文件。

## 7. R · Runtime Compiler 独立验证

**问题**：能否让已构建模块不经过完整 Sucrase 转换，同时保留动态编辑、独立安装和热更新？这是执行格式变更，不是 Preview 裁剪的一部分。

1. **先测量。** 在测试宿主记录首次导入 Core、`onReady`、首篇正文可见三个时间点，以及编译器初始化次数、模块转换数、转换累计时间。相同设备、浏览器和组合每组至少 20 次独立冷启动，分别报告中位数和 P95；排除在线请求或单独列出网络等待。仅在测试中插桩。
2. **做隔离原型。** 让 Build Host 预先产生 Loader 能直接执行的模块表示。定义显式格式标记、依赖和模块地址，不根据文件后缀或执行异常猜测格式。保留 `import.meta`、动态导入、导入属性、资源类型、循环引用与作用域语义。原型不与现行发布链路双写。
3. **验证可编辑性。** 区分已构建模块和用户实际编辑的源码。覆盖首次写入、覆盖撤销、别名更新、编译器替换、独立安装、Worker 初始化、源码模式与离线导出重开。验证编辑后不会错误复用旧的预转换代码或缓存。禁止从网络补取离线必需的编译器。
4. **决定是否推进。** 最小应用启动到 Ready 的完整源码转换次数应为零，默认 Wiki 的 Ready 中位数应有可重复提升，正文 P95 不应显著退化；同时比较最终 HTML 体积与源码编辑能力。若只延迟执行但仍需离线携带编译器，明确报告为启动优化，不记为交付裁剪。语义不等价、收益小于波动或必须维护两套兼容格式时，停止原型，保留现行实现。

## 8. 完成定义

- [ ] Kernel 的静态依赖、类型依赖和无 DOM 运行测试均通过，应用策略不再回流到内核。
- [ ] 应用和独立插件使用同一份公开能力判定，最小应用不交付 Preview 实现，默认应用完整可用。
- [ ] 插件安装、启用、卸载和失败回滚满足物理快照、修订、订阅和目录一致性要求。
- [ ] 全量检查、构建组合、浏览器手工验收、在线与离线用例都有实际结果；体积复测注明口径和例外。
- [ ] 所有调用方和责任文档同步更新，无旧接口、双读双写、临时白名单或遗留构建产物。
- [ ] R 单独记录继续、停止或尚未启动；不将未完成的实验列入本轮收益。
