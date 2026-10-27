import type { ResourceId } from '@lite-wiki/core'
import {
  collectModuleRequests,
  isRelativeImportSpecifier,
  type ModuleRequest,
  parseLiteWikiUserResourceSpecifier,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
} from '@lite-wiki/wiki-domain/component-imports.ts'

export type PreviewRuntimeModuleResolver = (request: ModuleRequest) => boolean

export function createPreviewModuleRequestKey(request: ModuleRequest): string {
  return `${request.specifier}\0${JSON.stringify(Object.entries(request.attributes).toSorted())}`
}

export function isPreviewVariableFileSpecifier(request: ModuleRequest): boolean {
  const specifier = request.specifier
  return (
    request.attributes.liteWiki === 'user-resource' &&
    !specifier.startsWith('$:/') &&
    !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(specifier) &&
    specifier.endsWith('.json')
  )
}

export function collectPreviewRuntimeDependencies(
  source: string,
  originPath: ResourceId | undefined,
  isRuntimeModule: PreviewRuntimeModuleResolver,
): ModuleRequest[] {
  return collectModuleRequests(source).filter((request) => {
    const specifier = request.specifier
    return (
      parseLiteWikiUserResourceSpecifier(specifier) !== null ||
      request.attributes.liteWiki === 'user-resource' ||
      (isRelativeImportSpecifier(specifier) && resolveComponentDependencyPath(specifier, originPath) !== null) ||
      (isRelativeImportSpecifier(specifier) && resolveLocalCssModuleFilePath(specifier, originPath) !== null) ||
      isPreviewVariableFileSpecifier(request) ||
      isPreviewRuntimeModuleSpecifier(request, isRuntimeModule)
    )
  })
}

export function isPreviewRuntimeModuleSpecifier(
  request: ModuleRequest,
  isRuntimeModule: PreviewRuntimeModuleResolver,
): boolean {
  if (request.attributes.type !== undefined) return false
  return isRuntimeModule(request)
}
