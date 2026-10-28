import type { ResourcePackageResolver } from '@lite-wiki/core'

/** 测试夹具的资源包归属策略：Core 和带模块别名的依赖资源归包，其余保持 loose。 */
export const resolveFixtureResourcePackage: ResourcePackageResolver = (record) => {
  if (record.id.startsWith('$:/core/')) {
    return { id: '$:/core', package: { title: 'LiteWiki Core', visible: true } }
  }
  if (record.id.startsWith('$:/dependencies/')) {
    const specifier = typeof record.fields.moduleAlias === 'string' ? record.fields.moduleAlias : null
    const packageName = specifier ? getBarePackageName(specifier) : null
    if (packageName) {
      return { id: `$:/dependencies/${packageName}`, package: { title: packageName, visible: false } }
    }
  }
  return null
}

function getBarePackageName(specifier: string): string | null {
  if (specifier.startsWith('@')) {
    const [scope, name] = specifier.split('/', 3)
    return scope && name ? `${scope}/${name}` : null
  }
  return specifier.split('/', 2)[0] || null
}
