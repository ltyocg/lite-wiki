/**
 * 面向用户实体的受控 Core API。
 *
 * 这里仅导出无宿主状态、无写入权限的纯 API。用户实体不会直接获得
 * ResourceStore、PluginHost 或其他宿主控制能力。
 */
export { createPluginResourcePath } from './resources/plugin-resource-path.ts'
export { isPluginId } from './plugin-types.ts'
