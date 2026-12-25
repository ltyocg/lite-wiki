# lite-wiki

![LiteWiki](logo-horizontal.svg)

lite-wiki 是一个可在浏览器中编辑的单文件 Wiki。应用、插件和内容都打包在一个 HTML 文件里，打开即可离线阅读和编辑，也可以把文件直接分享给他人。需要在线保存时，可运行自托管服务，将 Wiki 内容存入 SQLite。

## 快速开始

使用 Node.js 26 和 pnpm，在仓库根目录运行：

```sh
pnpm install
pnpm build
```

构建完成后，用浏览器直接打开 `dist/lite-wiki.html`，无需启动服务器。打开一篇文档，点击「编辑」，修改内容并查看实时预览，然后点击「应用更改」。最后点击「下载 HTML」保存新副本：应用更改只会更新当前页面，不会写回磁盘上的原文件。

默认界面支持：

- 按层级组织文档，按标题或路径查找页面。
- 编辑 Markdown、MDX 和纯文本文档，实时预览草稿。
- 创建和编辑 JSX / TSX 组件与 CSS Modules 样式，在 Wiki 内容中复用。

## 自托管

如果希望浏览器里的改动直接保存到服务器，完成默认构建后运行：

```sh
pnpm serve --data-dir ../lite-wiki-data
```

打开 `http://127.0.0.1:8080`，编辑文档并点击「应用更改」。看到「已保存到服务器」后，刷新页面可确认改动已保留。仍可随时点击「下载 HTML」，带走一份可离线编辑的副本。

服务仅监听本机回环地址，不内置登录。需要远程访问时，请用带认证的 HTTPS 反向代理；首次导入已有 HTML、部署和备份的步骤见[自托管指南](docs/cookbook/self-hosting.md)。

## 自定义构建

- **更换初始内容**：编辑[文档清单](content/documents.json)，将组件、样式和静态资源放入 [`content/`](content/AGENTS.md) 对应目录，再运行 `pnpm build`。
- **选择插件**：构建时用 `--plugins` 指定主界面和其他插件，例如选择 Minimal UI，或为默认 Wiki UI 加入 Worker 执行器。命令示例见[单文件构建指南](docs/cookbook/building-an-html.md)。

## 项目结构与开发

| 目录                                    | 职责                              |
| --------------------------------------- | --------------------------------- |
| [`packages/`](packages/AGENTS.md)       | 启动、模块运行时和核心平台        |
| [`plugins/`](plugins/AGENTS.md)         | Wiki 界面、内容编译和其他功能插件 |
| [`apps/server/`](apps/server/AGENTS.md) | 自托管 HTTP 服务和 SQLite 持久化  |
| [`scripts/`](scripts/AGENTS.md)         | 应用组装、内容收集和集成测试      |
| [`tools/`](tools/AGENTS.md)             | 插件脚手架、检查和打包工具        |

开发时可用 `pnpm typecheck` 检查类型、`pnpm test` 运行测试、`pnpm lint` 检查代码。更多说明见[架构总览](docs/architecture.md)、[插件开发指南](docs/cookbook/adding-a-plugin.md)和[开发验证](docs/testing.md)。
