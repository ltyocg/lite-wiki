import { createHostedResourceUri, parseResourceUri, type ResourceAddress } from './resource-address.ts'

/** 资源引用解析结果，以及它是否对应当前索引中的实体路径。 */
export interface ResolvedResource {
  /** 解析后的规范化资源地址。 */
  address: ResourceAddress
  /** 在给定资源路径列表中命中的实体路径；未命中时为 null。 */
  entityPath: string | null
}

/**
 * 将绝对资源 URI 或相对于当前资源的引用解析为资源地址。
 *
 * 相对引用仅在提供当前资源路径时有意义，路径解析交给原生 URL 完成。
 */
export function resolveResourceReference(
  reference: string,
  resources: readonly string[],
  currentResourcePath?: string,
): ResolvedResource | null {
  const canonicalReference = resolveCanonicalReference(reference, currentResourcePath)
  const address = canonicalReference ? parseResourceUri(canonicalReference) : null
  if (!address) return null

  const entityPath = resources.find((path) => path === address.path) ?? null
  return { address, entityPath }
}

/** 先尝试绝对资源地址，再按 home host 作为基准解析相对引用。 */
function resolveCanonicalReference(reference: string, currentResourcePath?: string): string | null {
  const absoluteAddress = parseResourceUri(reference)
  if (absoluteAddress) return absoluteAddress.canonicalUri
  if (!currentResourcePath) return null

  try {
    return new URL(reference, createHostedResourceUri('home', currentResourcePath)).href
  } catch {
    return null
  }
}
