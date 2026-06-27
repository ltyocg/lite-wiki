import type {LiteWikiDocument, LiteWikiUserComponentEntity} from '../types.ts'
import {
  collectModuleSpecifiers,
  isRelativeImportSpecifier,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
  rewriteComponentImportSpecifier,
  rewriteLocalStyleImportSpecifier,
  rewriteModuleSpecifiers
} from './component-imports.ts'
import type {LiteWikiComponentPath} from './wiki-paths.ts'

export function renameComponentReferencesInWorkspace(options: {
  documents: LiteWikiDocument[]
  newPath: LiteWikiComponentPath
  oldPath: LiteWikiComponentPath
  userComponents: LiteWikiUserComponentEntity[]
}): {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  if (options.oldPath === options.newPath) {
    return {
      documents: options.documents,
      userComponents: options.userComponents,
    }
  }

  return {
    documents: options.documents.map((document) => ({
      ...document,
      source: rewriteSourceForComponentRename({
        newPath: options.newPath,
        oldPath: options.oldPath,
        source: document.source,
      }),
    })),
    userComponents: options.userComponents.map((component) => {
      const isRenamedComponent = component.path === options.newPath
      const originPathBeforeRename = isRenamedComponent ? options.oldPath : component.path
      const originPathAfterRename = component.path

      return {
        ...component,
        parent: component.parent === options.oldPath ? options.newPath : component.parent,
        previewSource: rewriteSourceForComponentRename({
          newPath: options.newPath,
          oldPath: options.oldPath,
          originPathAfterRename,
          originPathBeforeRename,
          source: component.previewSource,
        }),
        source: rewriteSourceForComponentRename({
          newPath: options.newPath,
          oldPath: options.oldPath,
          originPathAfterRename,
          originPathBeforeRename,
          source: component.source,
        }),
      }
    }),
  }
}

function rewriteSourceForComponentRename(options: {
  newPath: LiteWikiComponentPath
  oldPath: LiteWikiComponentPath
  originPathAfterRename?: LiteWikiComponentPath
  originPathBeforeRename?: LiteWikiComponentPath
  source: string
}): string {
  const replacements: Record<string, string> = {}

  for (const specifier of collectModuleSpecifiers(options.source)) {
    const nextSpecifier = rewriteSpecifierForComponentRename({
      newPath: options.newPath,
      oldPath: options.oldPath,
      originPathAfterRename: options.originPathAfterRename,
      originPathBeforeRename: options.originPathBeforeRename,
      specifier,
    })
    if (nextSpecifier && nextSpecifier !== specifier) {
      replacements[specifier] = nextSpecifier
    }
  }

  return rewriteModuleSpecifiers(options.source, replacements)
}

function rewriteSpecifierForComponentRename(options: {
  newPath: LiteWikiComponentPath
  oldPath: LiteWikiComponentPath
  originPathAfterRename?: LiteWikiComponentPath
  originPathBeforeRename?: LiteWikiComponentPath
  specifier: string
}): string | null {
  const componentTarget = resolveComponentDependencyPath(
    options.specifier,
    options.originPathBeforeRename,
  )
  if (componentTarget) {
    const nextTarget = componentTarget === options.oldPath ? options.newPath : componentTarget
    const shouldRebaseRelativeImport =
      isRelativeImportSpecifier(options.specifier) &&
      options.originPathBeforeRename !== options.originPathAfterRename

    if (nextTarget !== componentTarget || shouldRebaseRelativeImport) {
      return rewriteComponentImportSpecifier({
        nextPath: nextTarget,
        originPath: options.originPathAfterRename,
        specifier: options.specifier,
      })
    }

    return null
  }

  const styleTarget = resolveLocalCssModuleFilePath(
    options.specifier,
    options.originPathBeforeRename,
  )
  if (
    styleTarget &&
    isRelativeImportSpecifier(options.specifier) &&
    options.originPathBeforeRename !== options.originPathAfterRename
  ) {
    return rewriteLocalStyleImportSpecifier({
      nextPath: styleTarget,
      originPath: options.originPathAfterRename,
      specifier: options.specifier,
    })
  }

  return null
}
