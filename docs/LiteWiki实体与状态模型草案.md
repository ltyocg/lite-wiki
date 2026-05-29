# LiteWiki 实体与状态模型草案

## 1. 文档目的

本文档用于整理 LiteWiki 下一阶段的实体、链接、状态与 shadow 机制设计草案。

本文档描述的是目标设计，不要求兼容当前实现。现有系统中按 `title` 解析文档、按标题作为唯一标识的模型，后续可直接移除，不纳入兼容范围。

## 2. 核心原则

- `$:/...` 表示内置实体空间。
- `$:/...` 对应内容是静态、不可直接修改、可作为源码 `import` 使用的内置组件或资源。
- `@:/...` 表示用户组件与状态实体空间。
- `doc:<id>` 表示文档实体空间。
- 不以 `$:/` 或 `@:/` 开头的 key，表示纯运行时内存状态，不持久化。
- 文档、组件、状态都按稳定路径或稳定 ID 寻址，不再按 `title` 寻址。
- `title` 只作为显示属性，不参与 canonical path。
- shadow 使用独立区域保存，修改后不要求立刻生效，需刷新页面后生效。

## 3. 路径空间

当前目录约定如下，后续可调整：

- 文档实体：`doc:<id>`
- 组件实体：`@:/components/<id>`
- 状态实体：`@:/state/...`

补充约束：

- `$:/...` 只用于内置空间。
- `@:/...` 只用于用户组件与状态空间。
- 文档和组件的 `<id>` 由系统生成，用户不手写。
- `<id>` 使用短 ID，可用字符集为 `[A-Za-z0-9]`，并由系统保证唯一。
- `@:/state/...` 使用语义化路径，不强制随机 ID。

示例：

```text
$:/core/mdx-components.tsx
$:/state/theme

doc:A7kP2xQ9
@:/components/B3nLm8Rt
@:/state/site
@:/state/layout
```

## 4. 内置实体与 Shadow

### 4.1 内置实体

- `$:/...` 表示 LiteWiki 内置实体。
- 内置实体默认不可直接修改。
- 内置实体的解析和加载方式保持现有 `$:/` 机制不变。

### 4.2 Shadow 区

- shadow 使用独立区域存放，不与普通 `@:/docs`、`@:/components`、`@:/state` 混放。
- shadow 只允许覆盖 `$:/...` 路径。
- 如果 shadow 区中存在某个 `$:/...` 的同路径覆盖项，则刷新后优先使用 shadow 内容。
- shadow 修改不要求即时生效，用户需要刷新页面后生效。
- shadow 不保留历史版本，同一个 `targetPath` 始终只保留当前生效记录。

### 4.3 解析优先级

当请求一个 `$:/...` 路径时：

1. 先检查 shadow 区是否存在覆盖该路径的实体。
2. 如果存在，返回 shadow 内容。
3. 如果不存在，回退到内置 `$:/...` 内容。

这样可以保证 `$:/` 开头组件的 `import` 与加载机制不用改动，只在启动时加入一次 shadow 覆盖合并。

### 4.4 Shadow 实体结构

结构：

```ts
type ShadowEntity = {
  path: `$:/${string}`
  contentType: string
  source: string
  createdAt: string
  updatedAt: string
}
```

字段说明：

- `path`：被覆盖的内置路径，必须是 `$:/...`
- `contentType`：shadow 内容类型
- `source`：覆盖源码
- `createdAt` / `updatedAt`：时间戳

约束：

- shadow 区内部应保证同一个 `path` 只有一条生效记录。

## 5. 文档链接协议

### 5.1 规范协议

文档链接唯一规范协议为：

```md
[文本](doc:<id>)
```

示例：

```md
[文档](doc:d_7xk2p9)
[章节说明](doc:d_7xk2p9#overview)
```

约束：

- `doc:<id>` 是唯一规范文档链接协议。
- 不再支持按 `title` 解析文档链接。
- 文档的 canonical path 也是 `doc:<id>`，不再存在 `@:/docs/<id>`。
- `#fragment` 预留给文档内锚点使用。
- `doc:<id>` 只指向文档实体，文档内容类型只支持 `text/markdown` 与 `text/mdx`。

### 5.2 编辑器行为

- 用户在输入 `(` 后触发文档搜索补全。
- 搜索结果按文档 `title` 匹配。
- 用户选中目标文档后，编辑器插入 `doc:<id>`。
- 编辑器可以把 `doc:<id>` 纯视觉装饰显示成当前标题。
- decoration 只影响显示，不改变底层源码。

示例：

源码实际为：

```md
[按钮组件](doc:d_7xk2p9)
```

编辑器视觉上可以显示为：

```md
[按钮组件](Button)
```

但底层仍然保存为 `doc:d_7xk2p9`。

## 6. 状态模型

状态分为两类：

### 6.1 实体状态

特征：

- key 以 `$:/` 或 `@:/` 开头
- 有实体承载
- 可持久化
- 保存时写回对应实体

示例：

```text
$:/state/theme
@:/state/site
@:/state/site#$.theme
```

### 6.2 运行时内存状态

特征：

- key 不以 `$:/` 或 `@:/` 开头
- 没有实体承载
- 不持久化
- 关闭页面后丢失

示例：

```text
editor/current-selection
ui/sidebar/open
preview/scroll-top
```

## 7. `@:/state/...#...` 规则

### 7.1 基本语义

- 不带 `#`：取整个 JSON 实体
- 带 `#`：取 JSON 实体中的某个属性或子节点
- `#` 后的表达式使用 JSONPath 风格语法

示例：

```text
@:/state/site
@:/state/site#$.theme
@:/state/site#$.layout.sidebarWidth
@:/state/site#$['menus'][0]['title']
```

### 7.2 JSONPath 子集

当前建议只支持可稳定指向单个节点、可写入的子集：

- `$.a`
- `$.a.b`
- `$['a']`
- `$['a']['b']`
- `$.items[0]`
- `$['items'][0]['title']`

明确不支持：

- `..`
- `*`
- `[?()]`
- union
- slice
- 一切会返回多节点结果的写法

### 7.3 持久化规则

- 读取 `@:/state/...#...` 时，先加载整个 `@:/state/...` JSON 实体。
- 定位到目标子路径后返回对应值。
- 对子路径写入时，最终仍写回整个 `@:/state/...` 实体。
- `@:/state/...` 实体本身直接存裸 JSON 值，不额外包 `{ value: ... }`。
- `@:/state/...` 允许非对象根值，例如字符串、数字、布尔值、`null` 或数组。
- 只有对象或数组根值才允许继续使用 `#...` 访问子路径。
- 如果根值是字符串、数字、布尔值或 `null`，则只能读取整个实体，不能继续取子路径。

## 8. 实体最小结构

### 8.1 文档实体

路径：

```text
doc:<id>
```

结构：

```ts
type DocEntity = {
  title: string
  parent: `doc:${string}` | null
  contentType: 'text/markdown' | 'text/mdx'
  source: string
  createdAt: string
  updatedAt: string
}
```

字段说明：

- `title`：显示标题，允许任意字符，可重复
- `parent`：父文档路径，用于表示树关系。文档树关系完全由该字段决定，不使用文件系统目录语义
- `contentType`：当前只支持 `text/markdown` 与 `text/mdx`
- `source`：文档原始源码
- `createdAt` / `updatedAt`：时间戳

示例：

```json
{
  "title": "React / Hooks: useEffect?",
  "parent": "doc:RootA1B2",
  "contentType": "text/mdx",
  "source": "# useEffect\n\n[返回首页](doc:Home9XyZ)",
  "createdAt": "2026-05-29T10:00:00.000Z",
  "updatedAt": "2026-05-29T12:30:00.000Z"
}
```

### 8.2 组件实体

路径：

```text
@:/components/<id>
```

结构：

```ts
type ComponentEntity = {
  title: string
  parent: `@:/components/${string}` | null
  contentType: 'text/mdx' | 'text/jsx' | 'text/tsx'
  source: string
  createdAt: string
  updatedAt: string
}
```

字段说明：

- `title`：显示标题，允许任意字符
- `parent`：父组件路径，用于表示树关系
- `contentType`：组件源码类型，当前草案保留 `mdx` / `jsx` / `tsx`
- `source`：组件原始源码
- `createdAt` / `updatedAt`：时间戳

### 8.3 状态实体

路径：

```text
@:/state/<name>
```

结构：

- 直接存 JSON 值
- 不强制包对象壳

示例：

```json
{
  "theme": "dark",
  "layout": {
    "sidebarWidth": 280
  }
}
```

对应访问方式：

```text
@:/state/site
@:/state/site#$.theme
@:/state/site#$.layout.sidebarWidth
```

## 9. 建议的统一解析层

后续实现建议统一拆成以下解析层：

- 实体路径解析：`$:/...`、`@:/...`
- Shadow 解析：对 `$:/...` 做启动时覆盖
- 文档协议解析：`doc:<id>`
- 状态子路径解析：`@:/state/...#<json-path>`
- 运行时状态解析：非 `$:/` / `@:/`

这几层职责应保持独立，避免把路径解析、链接解析、状态访问混在一起。

## 10. 当前草案中的已定事项

- `$:/...` 只用于内置、静态、可源码 `import` 的实体
- `@:/...` 用于用户组件与状态实体
- `doc:<id>` 用于文档实体
- 不再兼容按 `title` 解析
- 文档链接唯一规范协议是 `doc:<id>`
- 链接补全在输入 `(` 后触发
- `doc:<id>` 的标题显示只做纯视觉 decoration
- shadow 独立存放，刷新后覆盖同路径 `$:/...`
- `@:/state/...#...` 的 `#` 后使用可写 JSONPath 子集
- 文档实体路径是 `doc:<id>`
- 组件实体路径是 `@:/components/<id>`
- 状态实体路径是 `@:/state/...`
- `@:/state/...` 允许非对象根值
