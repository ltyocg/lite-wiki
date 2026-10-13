export function createCssModuleClassName(modulePath: string, localName: string): string {
  return `lw_${sanitizeCssIdentifier(localName)}_${createCssModuleScopeHash(modulePath)}`
}

export function createCssModuleScopeHash(modulePath: string): string {
  let hash = 2166136261
  for (let index = 0; index < modulePath.length; index += 1) {
    hash ^= modulePath.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function sanitizeCssIdentifier(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'class'
}
