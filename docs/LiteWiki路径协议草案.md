# LiteWiki 路径协议草案

## 1. 文档目的

本文档用于定义 LiteWiki 下一阶段的路径协议草案，统一物理路径、逻辑路径、运行时装载规则与文档引用规则。本文档描述的是拟议方案，不代表当前仓库已经完整实现。

约定：`$:/` 对应仓库中的 `src/` 根目录；也就是说，协议中的 `$:/boot/index.js` 对应的源码组织位置是 `src/boot/index.ts` 这一类源文件。

## 2. 设计目标

- 保留 `$:/` 作为系统级路径前缀。
- 将启动入口、内置运行时、用户覆写、用户组件、文档数据、可变文件区区分清楚。
- 让 `$:/var/` 成为统一的可变文件区，不再从目录层面强行拆分状态与配置。
- 让用户组件导入、文档引用、运行时文件访问三类路径语义清晰可辨。

## 3. 物理路径

当前约定的物理路径如下：

```text
$:/boot/index.js
$:/core/
$:/shadow/core/
$:/local/docs.json
$:/local/components/
$:/var/
$:/tmp/
```

在源码目录中的对应位置示例：

```text
src/boot/
src/core/
src/shadow/core/
src/local/docs.json
src/local/components/
src/var/
src/tmp/
```

各路径职责如下：

- `$:/boot/index.js`
  启动入口文件。页面引导时固定执行该文件，不可覆盖。

- `$:/core/`
  系统内置运行时目录。包含内置脚本、模块和运行时资源，默认只读。

- `$:/shadow/core/`
  用户对 `$:/core/` 的覆写目录。用于以“同路径覆盖”的方式替换内置运行时内容。修改后不要求立即生效，刷新页面后生效。

- `$:/local/docs.json`
  用户文档数据仓库。存放文档条目、树形关系、正文内容等文档相关数据。采用单文件存储，以避免文件系统目录结构对父子文档关系的限制。

- `$:/local/components/`
  用户组件源码目录。存放运行时新增或编辑的用户组件文件。

- `$:/var/`
  统一的持久可变文件区。状态、配置或其他运行时可读写文件均存放于此。文件本身必须是一个具体文件，可以是 `json`、`txt` 等任意格式。

- `$:/tmp/`
  临时产物目录。用于缓存、预览中间结果、临时编译产物等非持久内容。

## 4. 逻辑路径

### 4.1 `$:/...`

`$:/...` 表示系统路径、运行时文件路径或物理挂载路径。

它可直接对应以下文件树：

- `$:/boot/index.js`
- `$:/core/...`
- `$:/shadow/core/...`
- `$:/local/...`
- `$:/var/...`
- `$:/tmp/...`

`$:/` 可用于内部运行时装载，也可用于直接 import 或文件读写。

### 4.2 `@:/...`

`@:/...` 表示用户组件逻辑路径。

它直接映射到：

```text
@:/xxx  ->  $:/local/components/xxx
```

示例：

```ts
import Button from '@:/Button.jsx'
import Card from '@:/ui/Card.tsx'
```

对应物理位置：

```text
$:/local/components/Button.jsx
$:/local/components/ui/Card.tsx
```

说明：

- `@:/` 后面不再带 `components`。
- `@:/` 专门用于区分“用户组件导入”。
- 直接导入 `$:/local/components/*` 也是允许的。
- 在脚本或 MDX 中，推荐优先使用 `@:/...`，以便和其他 `$:/...` 导入区分语义。

### 4.3 文档引用

文档不使用 `$:/...` 或 `@:/...` 作为主要引用协议，而是直接使用文档名。

示例：

```md
[系统首页](系统首页)
[运行时说明](运行时说明#overview)
```

解析规则：

- 当引用目标不以 `$` 或 `@` 开头时，按“文档名”处理。
- 文档引用会解析到 `$:/local/docs.json` 中对应的文档条目。
- `#fragment` 可作为文档片段标识保留。

为了避免冲突，文档名称不能以 `$` 或 `@` 开头。

## 5. 启动与覆写规则

### 5.1 启动顺序

页面启动时按以下顺序执行：

1. 执行 `$:/boot/index.js`。
2. 装载 `$:/core/*`。
3. 装载 `$:/shadow/core/*`。
4. 若 `$:/shadow/core/*` 与 `$:/core/*` 存在同路径文件，则后者覆盖前者。

### 5.2 覆写规则

`$:/shadow/core/` 采用“同相对路径覆盖”的策略。

示例：

```text
$:/core/ui/button.js
$:/shadow/core/ui/button.js
```

则逻辑上最终生效的是：

```text
$:/shadow/core/ui/button.js
```

说明：

- 覆写发生在启动装载阶段。
- 不要求热更新。
- 用户修改 `$:/shadow/core/*` 后，需要刷新页面才生效。
- `$:/boot/index.js` 不参与覆盖。

## 6. `$:/var/` 协议

`$:/var/` 是统一的可变文件区，不再从协议层面拆分为 `state` 或 `config` 两种目录。

示例：

```text
$:/var/site.json
$:/var/theme.json
$:/var/layout.txt
$:/var/user/profile.json
```

### 6.1 快照式读取

如果通过 import 读取 `$:/var/` 下的文件，例如：

```ts
import siteConfig from '$:/var/site.json'
```

则得到的是一个模块快照。

这类读取：

- 不具有响应式能力。
- 不保证文件变化后自动同步到当前页面。
- 更接近“启动时或编译时读取一次”的行为。

### 6.2 响应式读取

如果需要响应式能力，应通过 runtime 对 `$:/var/` 文件的读、写和 change 事件监听机制来实现。

例如可以封装：

```ts
useVarState('$:/var/theme.json')
```

其内部基于 runtime 本身提供的能力，例如：

- 读取文件。
- 写入文件。
- 监听 change 事件。
- 在 React 中同步到组件状态。

也就是说：

- 是否响应式，不由目录决定。
- 是否响应式，由访问方式决定。

同一个 `$:/var/...` 文件，既可以被 import 成为快照，也可以被 runtime API 作为响应式状态源使用。

## 7. 路径判定规则

当系统遇到一个引用值时，可按以下顺序判定：

1. 以 `$:/` 开头。  
   视为系统路径或运行时文件路径。

2. 以 `@:/` 开头。  
   视为用户组件逻辑路径，映射到 `$:/local/components/`。

3. 其他情况。  
   视为文档引用，解析到 `$:/local/docs.json` 中的文档条目。

## 8. 示例

### 8.1 用户组件导入

```ts
import Button from '@:/Button.jsx'
import Dialog from '@:/ui/Dialog.tsx'
```

### 8.2 直接导入物理组件文件

```ts
import Button from '$:/local/components/Button.jsx'
```

### 8.3 读取可变配置快照

```ts
import siteConfig from '$:/var/site.json'
```

### 8.4 响应式读取可变文件

```ts
const [theme, setTheme] = useVarState('$:/var/theme.json')
```

### 8.5 文档引用

```md
[系统首页](系统首页)
[主题说明](主题说明#dark-mode)
```

## 9. 当前结论

本版协议的核心约定可以概括为：

- `$:/boot/index.js` 是固定启动入口，不可覆盖。
- `$:/core/` 是内置运行时目录。
- `$:/shadow/core/` 是对 `$:/core/` 的覆写层，刷新后生效。
- `@:/...` 直接映射到 `$:/local/components/...`。
- `$:/local/docs.json` 统一承载文档条目、树结构和正文内容。
- 文档引用使用文档名，不使用 `$:` 或 `@:` 前缀。
- `$:/var/` 是统一的可变文件区。
- `$:/var/` 的响应式能力由 runtime 访问方式决定，而不是由目录名决定。
