const publicRuntimeModuleIds: Readonly<Record<string, string>> = {
  '@lite-wiki/core': '$:/core/index.js',
  '@lite-wiki/workspace-ui/user': '$:/plugins/@lite-wiki/workspace-ui/user.js'
}

export function resolvePublicRuntimeModuleId(specifier: string): string | null {
  return publicRuntimeModuleIds[specifier] ?? null
}
