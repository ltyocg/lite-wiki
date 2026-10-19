const publicRuntimeModuleIds: Readonly<Record<string, string>> = {
  '@lite-wiki/core': '$:/core/kernel/user.js',
  '@lite-wiki/core/user': '$:/core/kernel/user.js',
  '@lite-wiki/preview': '$:/plugins/@lite-wiki/preview/user.js',
  '@lite-wiki/preview/user': '$:/plugins/@lite-wiki/preview/user.js',
}

export function resolvePublicRuntimeModuleId(specifier: string): string | null {
  return publicRuntimeModuleIds[specifier] ?? null
}
