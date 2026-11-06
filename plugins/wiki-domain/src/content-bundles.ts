import type { ResourceBundle } from '@lite-wiki/core'

/** 用户文档 Bundle 的 ResourceId。 */
export const documentsBundleId = '$:/documents'

export const documentsBundle: Pick<ResourceBundle, 'bundleType' | 'id'> = {
  bundleType: 'documents',
  id: documentsBundleId
}
