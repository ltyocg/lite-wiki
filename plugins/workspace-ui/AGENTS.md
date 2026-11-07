# plugins/workspace-ui

React Shell、Workspace 状态、编辑交互和预览渲染层——React 渲染组件（错误卡、渲染器壳）、编译产物的 Blob URL 模块图、scope 注册表和用户 API（`@lite-wiki/workspace-ui/user`），通过 Core 公开 API 和插件宿主接口协作。

## 边界

- 不得直接依赖 Core Platform、Persistence 或 `scripts/`，应通过 Core 公开 API 和 Application Host 接口使用它们。
- 可以使用 Core、Wiki Domain、CSS Modules 和 React 插件提供的能力，但不直接 import 内容编译实现。
- 与其他插件只通过公开 API 协作，不直接访问其他插件的内部实现。

## 约定

- react 等宿主桥接说明符经编译请求的 hostModules 数据放行，由本插件的渲染层在主线程解析；本插件负责编译产物 Blob URL 模块图与 scope 注册表。
