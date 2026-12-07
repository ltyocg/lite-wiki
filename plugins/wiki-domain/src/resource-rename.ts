import {
  isRelativeImportSpecifier,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
  rewriteComponentImportSpecifier,
  rewriteModuleRequests
} from './component-imports.ts'
import { updateEntities, updateEntity } from './entity-updates.ts'
import type { LiteWikiDocument, LiteWikiUserComponentEntity } from './local-store.ts'
import { rewriteMdxModuleStatements } from './mdx-imports.ts'

export function renameComponentResourceReferences({
  documents,
  userComponents,
  pathChanges
}: {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  pathChanges: ReadonlyMap<string, string>
}): {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  if (pathChanges.size === 0) return { documents, userComponents }

  const previousPaths = new Map(Array.from(pathChanges, ([from, to]) => [to, from]))
  return {
    documents: updateEntities(documents, (document) =>
      document.contentType !== 'text/mdx'
        ? document
        : updateEntity(document, {
            source: rewriteResourceImports(document.source, pathChanges, undefined, undefined, { mdx: true })
          })
    ),
    userComponents: updateEntities(userComponents, (component) => {
      const previousPath = previousPaths.get(component.path) ?? component.path
      return updateEntity(component, {
        source: rewriteResourceImports(component.source, pathChanges, previousPath, component.path),
        previewSource: rewriteResourceImports(component.previewSource, pathChanges, previousPath, component.path)
      })
    })
  }
}

export function rewriteResourceImports(
  source: string,
  pathChanges: ReadonlyMap<string, string>,
  previousPath?: string,
  nextPath = previousPath,
  options?: { mdx?: boolean }
): string {
  if (pathChanges.size === 0) return source

  const rewriteBlock = (block: string) =>
    rewriteModuleRequests(block, ({ attributes, specifier, specifierStart }) => {
      if (attributes.resolver === 'documents') return null
      const target =
        resolveComponentDependencyPath(specifier, previousPath) ??
        resolveLocalCssModuleFilePath(specifier, previousPath)
      if (!target) return null
      const nextTarget = pathChanges.get(target) ?? target
      const rebase = previousPath !== nextPath && isRelativeImportSpecifier(specifier)
      if (nextTarget === target && !rebase) return null
      const rewritten = rewriteComponentImportSpecifier({ nextPath: nextTarget, originPath: nextPath, specifier })
      if (rewritten === specifier) return null
      const quote = block[specifierStart - 1]
      const escaped = rewritten.replaceAll('\\', '\\\\').replaceAll(quote, '\\' + quote)
      return quote === '`' ? escaped.replaceAll('${', '\\${') : escaped
    })

  return options?.mdx ? rewriteMdxModuleStatements(source, rewriteBlock) : rewriteBlock(source)
}
