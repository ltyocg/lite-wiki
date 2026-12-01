# 构建单文件 HTML

目标：在仓库根目录构建一个可独立打开的 lite-wiki HTML，并确认产物使用所选组合。先按[根约定](../../AGENTS.md#命令与验证)安装依赖。

## 1. 构建默认应用

```sh
pnpm build
```

打开 `dist/lite-wiki.html`，应看到默认 Wiki Shell。

## 2. 按需选择组合或源码目标

```sh
pnpm build --plugins "minimal-shell,noscript" --output lite-wiki-minimal.html
pnpm build --source-plugins wiki-shell --output lite-wiki-source.html
```

- 第一条选择 Minimal Shell 和无脚本降级输出。`--plugins` 接受[插件目录](../../scripts/lib/first-party-plugin-catalog.ts)里的目录名或包 ID；组合应选一个 Shell。需要按 Shell 扩展活动 provider 时，[组合定义](../../scripts/lib/plugin-selection.ts)决定名单，而不是包的导入闭包。
- 第二条保留已启用的 `wiki-shell` 的源码，其余插件仍走编译目标。要为所有已启用插件保留源码，用 `--source`，不要与 `--source-plugins` 混用。Worker 编译入口仍生成 JavaScript。`--output` 只接受单个 `.html` 文件名，产物和同名报告仍写入 `dist/`。

## 3. 验证结果

1. 在浏览器打开本次生成的文件，确认所选 Shell 能启动。验证 Wiki Shell 的保存时，编辑一份测试文档，导出并重新打开，确认修改保留。
2. 用同名 `.build-report.json` 检查产物体积和预算；需要检查的指标见[测试约定](../testing.md#构建报告)。
3. 如果改过格式或持久化，补 [HTML 回归测试](../../scripts/html-output.test.ts) 同时覆盖构建和导出，并按[验证矩阵](../testing.md#验证矩阵)运行检查。
