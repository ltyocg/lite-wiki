export function createCssModuleScopeHash(modulePath: string): string {
  let hash = 2166136261
  for (let index = 0; index < modulePath.length; index += 1) {
    hash ^= modulePath.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}
