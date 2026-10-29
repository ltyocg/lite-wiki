import type { CoreResourceBundle, DependencyResourceBundle, ResourceBundleResolver } from '@lite-wiki/core'

/** 测试夹具的 Resource Bundle 归属策略：Core 和带模块别名的依赖资源归入 Bundle，其余保持 loose。 */
export const resolveFixtureResourceBundle: ResourceBundleResolver = (resource) => {
  if (resource.id.startsWith('$:/core/')) {
    const bundle: CoreResourceBundle = {
      id: '$:/core',
      readonly: true,
      bundleType: 'core',
      entries: []
    }
    return bundle
  }
  if (resource.id.startsWith('$:/dependencies/')) {
    const relativePath = resource.id.slice('$:/dependencies/'.length)
    const moduleName = relativePath.split('/')[0]?.replace(/\.js$/, '') ?? ''
    const packageName = moduleName.endsWith('-jsx-runtime')
      ? moduleName.slice(0, -'-jsx-runtime'.length)
      : moduleName
    const moduleAlias = moduleName.endsWith('-jsx-runtime') ? packageName + '/jsx-runtime' : packageName
    if (packageName) {
      const bundle: DependencyResourceBundle = {
        id: '$:/dependencies/' + packageName,
        readonly: true,
        bundleType: 'dependency',
        title: packageName,
        version: 'test',
        moduleAliases: { [resource.id]: moduleAlias },
        entries: []
      }
      return bundle
    }
  }
  return null
}
