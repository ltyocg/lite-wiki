import {
  isRelativeImportSpecifier,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath
} from './component-imports.ts'
import { parseComponentResourceId } from './wiki-paths.ts'

/**
 * Preview 编译依赖解析模块：把导入说明符映射为实体池依赖，由编译底座在 Worker 内加载。
 * 协议类型在插件内就地声明（结构化兼容），权威类型归编译底座；形态校验由 Worker 加载时兜底。
 */

/** 实体池名；主线程请求组装与 Worker 内依赖解析共用同一组常量。 */
export const componentsPool = 'components'
export const documentsPool = 'documents'

export type PreviewDependencyOrigin = {
  path: string
  pool: string
}

export type PreviewDependencyRule = { kind: 'module'; path: string; pool: string } | { kind: 'style'; path: string }

export type PreviewDependencyResolver = {
  resolveDependency(specifier: string, origin: PreviewDependencyOrigin | undefined): PreviewDependencyRule | null
}

/**
 * 说明符 → 实体池依赖。`$:/components/` 前缀与相对导入按组件/样式路径解析；
 * documents 池不支持相对导入（保持既有编译语义），裸说明符不参与解析。
 */
export function resolveDependency(
  specifier: string,
  origin: PreviewDependencyOrigin | undefined
): PreviewDependencyRule | null {
  const originPath = origin?.pool === documentsPool ? undefined : origin?.path
  const resource = parseComponentResourceId(specifier)
  if (resource !== null) {
    return resource.kind === 'style'
      ? { kind: 'style', path: resource.path }
      : { kind: 'module', path: resource.path, pool: componentsPool }
  }
  if (originPath === undefined || !isRelativeImportSpecifier(specifier)) return null
  const stylePath = resolveLocalCssModuleFilePath(specifier, originPath)
  if (stylePath !== null) return { kind: 'style', path: stylePath }
  const componentPath = resolveComponentDependencyPath(specifier, originPath)
  if (componentPath !== null) return { kind: 'module', path: componentPath, pool: componentsPool }
  return null
}
