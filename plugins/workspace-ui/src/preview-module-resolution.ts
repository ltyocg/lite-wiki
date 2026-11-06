import { parseResolverResourceSpecifier } from '@lite-wiki/core'
import { collectModuleRequests, type ModuleRequest, runtimeResolverAttributeKey } from '@lite-wiki/runtime'
import {
  isRelativeImportSpecifier,
  parseComponentResourceId,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath
} from '@lite-wiki/wiki-domain/helpers'

export type PreviewRuntimeModuleResolver = (request: ModuleRequest) => boolean

export function collectPreviewRuntimeDependencies(
  source: string,
  originPath: string | undefined,
  isRuntimeModule: PreviewRuntimeModuleResolver
): ModuleRequest[] {
  return collectModuleRequests(source).filter((request) => {
    const specifier = request.specifier
    return (
      parseResolverResourceSpecifier(specifier) !== null ||
      parseComponentResourceId(specifier) !== null ||
      request.attributes[runtimeResolverAttributeKey] !== undefined ||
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
