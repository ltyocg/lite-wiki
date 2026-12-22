---
name: ts-inferable-types
description: 精简 lite-wiki 中可由 TypeScript 推断的冗余标注，保留类型约束和导出签名。用于明确要求清理返回类型、变量、类属性或参数标注的任务，不用于普通功能改动。
---

# ts-inferable-types：清理 TS 可推断类型

只删除不改变所需类型信息的标注。空容器、上下文类型、只读或可选属性契约、独立函数的参数往往需要显式类型；不要动类型谓词、`asserts`、`this` 参数、构造函数参数属性、`satisfies` 或 `as`。

在仓库根目录运行命令，先用 `pnpm typecheck` 确认基线。语义分析依赖仓库的 `@typescript/typescript6` 编译器 API；`pnpm typecheck` 仍用项目自己的 `tsc -b` 做跨文件检查。

## 1. 用 Oxlint 检查简单标注

`pnpm lint` 已启用 `typescript/no-inferrable-types`。只检查这一条，或确认命中项后应用建议时，请指定本次要处理的文件：

```text
pnpm exec oxlint -A all -D typescript/no-inferrable-types <文件路径>
pnpm exec oxlint -A all -D typescript/no-inferrable-types --fix-suggestions <文件路径>
```

这条规则不比较推断前后的类型。例如 `export const name: string = 'wiki'` 删掉标注后会暴露字面量类型。不要对有意保留标注的文件批量应用建议；确有必要时为该处标注保留理由并局部禁用规则。

## 2. 用脚本分析类型推断

默认只预览带实现的返回类型和带初始化器的变量、类属性标注。先看报告，再用相同的目录或文件范围加 `--apply`。需要处理参数时再用 `--params-only` 预览、应用；这一步也包含默认参数。

```text
node .agents/skills/ts-inferable-types/scripts/trim-types.ts --verbose
node .agents/skills/ts-inferable-types/scripts/trim-types.ts --apply
node .agents/skills/ts-inferable-types/scripts/trim-types.ts --params-only --verbose
node .agents/skills/ts-inferable-types/scripts/trim-types.ts --params-only --apply
```

用 `--only=<路径子串>` 限制范围，`--params` 同时分析参数，`--tsconfig=a.json,b.json` 覆盖默认的 `tsconfig.json` 及其 references。`--report=<路径>` 输出含删除/保留原因的 JSON，作为临时文件，不提交。

脚本试删后要求类型双向可赋值，拒绝新增的 `any`、`never` 或 `{}`。随后用实际删除后的文本重新诊断，在内存中对比单文件的 `.d.ts`；签名变化或声明无法生成时，保留相关标注。声明文本比较有意偏保守，不等于全项目 API 验证。

## 3. 清理导入并验证

每轮应用后，先用 `pnpm exec oxlint <文件路径>` 查看未使用项。用 `pnpm exec oxlint --fix <文件路径>` 清理导入，不要对整个工作区批量修复。`eslint/no-unused-vars` 配置了导入修复，未使用的类型别名、变量等声明仍需人工判断。

`--fix` 也可能应用其他规则或删除未使用的**值导入**。检查实际 diff：如果需要模块副作用，保留 `import './module.ts'`，不要删掉模块加载。

只格式化本次改动的文件，运行 `pnpm typecheck`、`pnpm lint`、`pnpm test` 和 `git diff --check`。检查导出签名及跨文件用法；有调用方影响时恢复对应的标注，而不是回退整个文件。

修改技能脚本本身后，运行 `node --test .agents/skills/ts-inferable-types/scripts/trim-types.test.ts` 验证试删行为。
