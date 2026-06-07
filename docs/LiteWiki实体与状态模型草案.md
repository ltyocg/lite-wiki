# LiteWiki 实体与状态模型草案

## 1. 文档目的

本文档用于区分 LiteWiki 当前已经落地的实体模型，以及下一阶段仍在讨论中的扩展方向。和旧版文档不同，这里不再把“现状”和“设想”混为一谈。

## 2. 当前已落地的实体模型

### 2.1 实体空间

当前仓库中，真正已经被实现并参与运行的实体空间如下：

- 文档实体：`doc:<id>`
- 用户组件实体：`@:/components/<id>`

当前还没有落地：

- `@:/state/...` 状态实体
- Shadow 覆盖区
- `$:/...` 的用户态覆写机制

### 2.2 路径规则

当前路径规则由 `src/features/wiki/lib/wiki-paths.ts` 定义：

- 文档路径前缀固定为 `doc:`
- 组件路径前缀固定为 `@:/components/`
- `id` 可用字符集为 `[A-Za-z0-9]+`
- 文档与组件的新建 ID 由系统自动生成

示例：

```text
doc:Home9XyZ
doc:RunTime1A
@:/components/BtnDemo1
@:/components/Ab12Cd34
```

### 2.3 标题与路径关系

当前实现已经满足以下规则：

- `title` 只是显示字段
- `title` 不参与 canonical path
- 文档跳转、补全和 hover 都以路径 / ID 为准
- 用户组件导入也以 `@:/components/<id>` 为准

也就是说，当前系统已经不再是“按标题寻址”的模型。

## 3. 当前已落地的数据结构

### 3.1 文档实体

```ts
type LiteWikiDocument = {
  id: string
  kind: 'document'
  path: `doc:${string}`
  parent: `doc:${string}` | null
  title: string
  contentType: 'text/markdown' | 'text/mdx'
  source: string
  createdAt: string
  updatedAt: string
  system?: boolean
}
```

说明：

- `parent` 已在模型中存在，但当前 UI 还没有把它渲染成文档树。
- `system?: true` 用于系统种子文档和运行时索引文档。

### 3.2 用户组件实体

```ts
type LiteWikiUserComponentEntity = {
  id: string
  kind: 'component'
  path: `@:/components/${string}`
  parent: `@:/components/${string}` | null
  title: string
  contentType: 'text/jsx' | 'text/tsx'
  source: string
  createdAt: string
  updatedAt: string
  system?: boolean
}
```

说明：

- 当前可导入的用户代码实体只有这一类。
- `parent` 同样已在模型中保留，但暂未用于可见树结构。

### 3.3 编辑器状态

当前运行时中的编辑器态是一个单独的派生状态，而不是持久化实体：

```ts
type EditorState = {
  id: string
  kind: 'document' | 'component'
  mode: 'new' | 'edit'
  path: `doc:${string}` | `@:/components/${string}`
  originalPath: (`doc:${string}` | `@:/components/${string}`) | null
  parent: `doc:${string}` | `@:/components/${string}` | null
  title: string
  contentType: 'text/markdown' | 'text/mdx' | 'text/jsx' | 'text/tsx'
  source: string
}
```

它会在保存时写回对应实体，未保存时只存在于 React 状态中。

## 4. 当前已落地的链接与导入协议

### 4.1 文档链接

当前文档内部链接协议只有一种：

```md
[文本](doc:<id>)
```

示例：

```md
[系统首页](doc:Home9XyZ)
[运行时说明](doc:RunTime1A#overview)
```

行为：

- 预览中识别 `doc:<id>` 并视为内部跳转。
- 编辑器补全与 hover 也都基于 `doc:<id>`。
- 缺失文档会在打开时自动创建同 ID 草稿。

### 4.2 用户组件导入

当前可导入的用户组件协议是：

```ts
import Button from '@:/components/BtnDemo1'
```

规则：

- 仅允许默认导入
- 仅允许导入组件实体
- 找不到组件时直接报错
- 循环组件导入会直接报错

### 4.3 受控导入

当前还支持以下受控导入：

```ts
import {Callout, StoryLink, TwoColumns} from '#lite-wiki/mdx'
import React from 'react'
import {jsx, jsxs} from 'react/jsx-runtime'
```

除此之外的裸模块导入都不在当前支持范围内。

## 5. 当前已落地的存储模型

### 5.1 种子条目

当前仓库里的系统种子不再来自 `src/data/wiki.json`，而是来自：

- `entries/.meta.json`
- `entries/*.md`
- `entries/*.mdx`
- `entries/*.jsx`
- `entries/*.tsx`

构建阶段会把它们打包进 HTML 中的 `lite-wiki:entries-store`。

### 5.2 本地草稿

运行时本地持久化当前只有一类：

```ts
type StoredWorkspace = {
  documents?: LiteWikiDocumentSeed[]
  userComponents?: LiteWikiUserComponentSeed[]
}
```

保存位置：

- `localStorage['lite-wiki:entries:v4']`

这意味着目前持久化的只有：

- 文档列表与内容
- 用户组件列表与内容

当前并没有单独的：

- 状态实体仓库
- shadow 仓库
- 主题 / 语言偏好仓库

### 5.3 系统种子补回

当前初始化时会做“缺失补回”：

- 如果本地 workspace 缺少某个系统种子路径，则自动补回
- 如果本地已有同路径记录，则保留本地版本

这是一种“合并缺失种子”的策略，不是完整的 shadow 覆盖机制。

## 6. 当前模型已经确认的事实

以下事项已经是当前实现的一部分，不再属于纯草案：

- 文档 canonical path 是 `doc:<id>`
- 用户组件 canonical path 是 `@:/components/<id>`
- 标题不参与路径计算
- 文档链接以 `doc:<id>` 为准
- 用户组件导入以 `@:/components/<id>` 为准
- 文档内容类型只支持 `text/markdown` 和 `text/mdx`
- 组件内容类型只支持 `text/jsx` 和 `text/tsx`
- 编辑器会基于文档路径做补全与标题提示
- 本地持久化对象当前只有 `documents` 和 `userComponents`

## 7. 仍属于草案、尚未实现的部分

下面这些内容仍然是后续设计方向，当前仓库并没有完整实现。

### 7.1 `$:/...` Shadow 覆盖

待讨论目标：

- 为 `$:/...` 建立单独 shadow 区
- 允许用户覆盖内置模块或资源
- 修改后刷新页面再生效

当前状态：

- 仓库中没有 shadow 存储结构
- 启动流程中也没有 shadow 合并逻辑

### 7.2 `@:/state/...` 状态实体

待讨论目标：

- 引入 `@:/state/<name>` 形式的持久化状态实体
- 允许通过 `#` 访问 JSON 子路径
- 用统一实体模型承载主题、布局、站点配置等状态

当前状态：

- 没有 `@:/state/...` 路径空间
- 没有 JSONPath 子路径读写
- 主题和语言也没有通过实体持久化

### 7.3 JSONPath 子路径语法

旧草案中提到的下面这些形式：

```text
@:/state/site
@:/state/site#$.theme
@:/state/site#$.layout.sidebarWidth
```

目前都还只是提案，尚未进入仓库实现。

## 8. 后续扩展建议

如果继续沿当前模型演进，建议按下面的顺序推进：

1. 先把“已落地模型”和“草案模型”继续分开维护，不要再回到标题寻址。
2. 如果要加入 `@:/state/...`，优先定义持久化边界和迁移方式。
3. 如果要加入 shadow，优先明确 `$:/...` 覆盖的加载时机与刷新策略。
4. 在 UI 真正消费 `parent` 之前，不要把它误写成已经有树视图。

## 9. 当前结论

截至当前仓库状态，LiteWiki 的实体模型可以概括为：

- 文档用 `doc:<id>`
- 用户组件用 `@:/components/<id>`
- 标题只是显示字段
- 本地持久化只保存文档和用户组件
- `@:/state/...` 与 shadow 仍是下一阶段设计议题
