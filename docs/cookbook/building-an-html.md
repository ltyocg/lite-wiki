# 构建单文件 HTML

目标：在仓库根目录构建一个可独立打开的 lite-wiki HTML，并确认产物使用所选组合。先按[根约定](../../AGENTS.md#命令与验证)安装依赖。

## 1. 构建默认应用

```sh
pnpm build
```

打开 `dist/lite-wiki.html`，应看到支持阅读和编辑实时预览的默认 Wiki UI；编译默认在 Worker 中运行。

发布文档会在组装前检查 ID 和层级。如果构建报告 `content/documents.json` 中有重复 ID、缺失父文档、层级成环或重复路径，请修正对应条目后重跑构建。

## 2. 按需选择组合或源码目标

```sh
pnpm build --plugins "minimal-ui,noscript" --output lite-wiki-minimal.html
pnpm build --source-plugins wiki-ui --output lite-wiki-source.html
pnpm build --plugins "wiki-ui,worker-executor,minimal-ui,loading" --output lite-wiki-ui-choice.html
```

- 第一条选择 Minimal UI 和无脚本降级输出。`--plugins` 可选择[发现的插件](../subsystems/plugin-system.md#应用插件发现)，组合至少需要一个主界面。只选 `wiki-ui` 时，其[插件硬依赖](../subsystems/plugin-system.md#包与资源交付)也会被打包并启用。
- 第二条保留已启用的 `wiki-ui` 的源码，其余插件仍走编译目标。要为所有已启用插件保留源码，用 `--source`，不要与 `--source-plugins` 混用。Worker 启动脚本仍生成 JavaScript。`--output` 只接受单个 `.html` 文件名，产物仍写入 `dist/`。
- 第三条生成可在启动时[选择主界面](../subsystems/plugin-system.md#主界面挂载与清理)的 HTML。打开后选择一个主界面，点击「保存 HTML」，打开下载的文件，应直接进入所选界面；重新打开构建产物仍会看到选项。

要对比执行线程，只改变执行器：

```sh
pnpm build --plugins wiki-ui --output wiki-main-thread.html
pnpm build --plugins "wiki-ui,worker-executor" --output wiki-worker.html
pnpm plugin build plugins/worker-executor
```

打开两份 HTML，正文标题、链接和图片应相同。编辑同一文档时，两边均默认实时显示草稿，都可以关闭「实时预览」；取消后正文不变。区别在浏览器开发者工具中：前者不创建内容 Worker，后者首次编译时创建并复用 Worker。

也可在第一份 HTML 的「可选插件」中安装可信的 `dist/plugins/worker-executor/resource-bundles.json`，再禁用或卸载，点击「下载 HTML」保留选择。整个过程无需联网。自托管页面的组合由部署的构建决定。

## 3. 构建加密的 HTML

```sh
LITE_WIKI_PASSWORD='你的密码' pnpm build --plugins "loading,noscript,wiki-ui,worker-executor,encryption" --output lite-wiki-encrypted.html
```

PowerShell 7 中先执行 `$env:LITE_WIKI_PASSWORD = '你的密码'`，再运行同一条 `pnpm build`。口令只从环境变量读取，没有对应的命令行选项；未设置时构建失败并提示 `LITE_WIKI_PASSWORD`。

`encryption` 是可选插件，上面的组合在默认插件之外加入了它。打开 `dist/lite-wiki-encrypted.html`，应先看到解锁框，输入口令后才显示文档。用文本编辑器在产物中搜索任一文档的标题或正文，应找不到明文。解锁后编辑文档并下载 HTML，下载的文件同样需要口令才能打开。加密范围和限制见[内容加密](../subsystems/encryption.md)。

## 4. 验证结果

1. 在浏览器打开本次生成的文件，确认所选主界面能启动。验证 Wiki UI 的保存时，编辑一份测试文档，导出并重新打开，确认修改保留。
2. 如果改过格式或持久化，补 [HTML 回归测试](../../scripts/html-output.test.ts) 同时覆盖构建和导出，并按[验证矩阵](../testing.md#验证矩阵)运行检查。
