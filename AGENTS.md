# AGENTS.md — lite-wiki

lite-wiki 将平台、插件和内容组装为一个可在浏览器中编辑、导出的 HTML 文件。修改 `packages/`、`plugins/`、`tools/` 或应用构建前，先读[架构总览](docs/architecture.md)。从仓库根到目标文件，逐层阅读适用的 `AGENTS.md`；子目录补充本地约定，跨包契约查阅架构总览指向的专题文档。

## 全局规则

- Windows 上执行命令优先用 PowerShell 7（`pwsh.exe`）。文本使用 UTF-8（无 BOM），协作回复使用简体中文。
- 使用 Node.js 和 pnpm，不使用 npm。新增或重构逻辑用 TypeScript / TSX，不新增 JavaScript 源文件。
- 需要覆盖页面内容的对话框或浮层使用原生模态 `<dialog>` 或 Popover API 进入 top layer；`z-index` 只用于局部层叠，不用超大数值抢占全局层级。
- 除非用户明确要求，不保留旧 API、兼容层、迁移逻辑、回退路径或双写/双读。改动接口时同步修改调用方。
- 优先在现有模块内改动；不要为局部需求引入不必要的基础设施、大型依赖或额外状态管理。
- 源码保持精炼；TypeScript 能推断出的类型不显式标注。

## 仓库索引

| 目录                                    | 职责                                 |
| --------------------------------------- | ------------------------------------ |
| [`apps/server/`](apps/server/AGENTS.md) | 自托管 Wiki 的 Node 应用宿主         |
| [`packages/`](packages/AGENTS.md)       | Boot、Runtime 和 Core 平台包         |
| [`plugins/`](plugins/AGENTS.md)         | 内容领域、编译扩展、主界面和启动插件 |
| [`tools/`](tools/AGENTS.md)             | Build Host 上的可复用构建工具        |
| [`scripts/`](scripts/AGENTS.md)         | 应用组装、内容收集和跨包集成测试     |
| [`content/`](content/AGENTS.md)         | 随应用发布的内容                     |
| [`docs/`](docs/AGENTS.md)               | 架构、专题契约、验证与文档维护约定   |

## 命令与验证

```sh
pnpm install
pnpm fmt
pnpm typecheck
pnpm test
pnpm lint
pnpm build
```

`pnpm fmt` 会写入文件；只格式化本次修改时，传入具体路径。根据[验证矩阵](docs/testing.md#验证矩阵)选择检查，最后运行 `git diff --check`，只报告实际执行的验证。

## 维护这些约定

根文件只放全局规则、导航和常用命令；局部规则放在最近的 `AGENTS.md`。跨包改动同步更新受影响的专题契约，不向各层复制同一份规则。[文档分层与写法](docs/AGENTS.md)定义各类约定的归属。
