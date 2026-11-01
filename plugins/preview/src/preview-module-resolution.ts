import {
  collectModuleRequests,
  isRelativeImportSpecifier,
  type ModuleRequest,
  parseLiteWikiBundleResourceSpecifier,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath
} from '@lite-wiki/wiki-domain/helpers'

export type PreviewRuntimeModuleResolver = (request: ModuleRequest) => boolean

export function createPreviewModuleRequestKey(request: ModuleRequest): string {
  return `${request.specifier}\0${JSON.stringify(Object.entries(request.attributes).toSorted())}`
}

export function collectPreviewRuntimeDependencies(
  source: string,
  originPath: string | undefined,
  isRuntimeModule: PreviewRuntimeModuleResolver
): ModuleRequest[] {
  return collectModuleRequests(source).filter((request) => {
    const specifier = request.specifier
    return (
      parseLiteWikiBundleResourceSpecifier(specifier) !== null ||
      request.attributes.bundle !== undefined ||
      (isRelativeImportSpecifier(specifier) && resolveComponentDependencyPath(specifier, originPath) !== null) ||
      (isRelativeImportSpecifier(specifier) && resolveLocalCssModuleFilePath(specifier, originPath) !== null) ||
      isPreviewRuntimeModuleSpecifier(request, isRuntimeModule)
    )
  })
}

export function isPreviewRuntimeModuleSpecifier(
  request: ModuleRequest,
  isRuntimeModule: PreviewRuntimeModuleResolver
): boolean {
  if (request.attributes.type !== undefined) return false
  return isRuntimeModule(request)
}
