import type { ResourceBundle } from '@lite-wiki/core'

/** 用户内容 Bundle 的名称枚举；同时是 `with { bundle: '<name>' }` 导入属性的合法值。 */
export const liteWikiBundleNames = ['components', 'documents'] as const
export type LiteWikiResourceBundleName = (typeof liteWikiBundleNames)[number]

export function isLiteWikiBundleName(value: unknown): value is LiteWikiResourceBundleName {
  return liteWikiBundleNames.includes(value as LiteWikiResourceBundleName)
}

/** 用户文档 Bundle 的 ResourceId。 */
export const documentsBundleId = '$:/documents'
/** 用户组件与样式 Bundle 的 ResourceId。 */
export const componentsBundleId = '$:/components'

export const documentsBundle: Pick<ResourceBundle, 'bundleType' | 'id'> = {
  bundleType: 'documents',
  id: documentsBundleId
}

export const componentsBundle: Pick<ResourceBundle, 'bundleType' | 'id'> = {
  bundleType: 'components',
  id: componentsBundleId
}
