import { rewriteModuleRequests } from '@lite-wiki/runtime'
import { updateEntities, updateEntity } from './entity-updates.ts'
import type { LiteWikiDocument, LiteWikiUserComponentEntity } from './local-store.ts'
import { rewriteMdxModuleStatements } from './mdx-imports.ts'
import { documentsImportResolverName } from './wiki-paths.ts'

const fencedCode = /^ {0,3}(`{3,}|~{3,})[^\r\n]*\r?\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*\r?$|(?![\s\S]))/gm
const jsxTag = /<[A-Za-z][\w.:-]*(?:[^<>"']|"[^"]*"|'[^']*')*>/
const markdownMarkup = new RegExp(
  [
    /(?<!`)(`+)[\s\S]*?(?<!`)\1(?!`)/.source,
    /(]\([ \t]*|^ {0,3}\[[^\]\r\n]+]:[ \t]*)(<[^<>\r\n]*>|(?:[^\s()<>\\]|\\[^\r\n]|\([^()\r\n]*\))+)/.source,
    '(' + jsxTag.source + ')'
  ].join('|'),
  'gm'
)

export function renameDocumentReferencesInWorkspace(options: {
  documents: LiteWikiDocument[]
  previousDocuments: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  updatedAt: string
}): {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  const nextPathById = new Map(options.documents.map((document) => [document.id, document.canonicalPath] as const))
  const changedPaths = new Map<string, string>()

  for (const previousDocument of options.previousDocuments) {
    const nextPath = nextPathById.get(previousDocument.id)
    if (nextPath && nextPath !== previousDocument.canonicalPath) {
      changedPaths.set(previousDocument.canonicalPath, nextPath)
    }
  }

  if (changedPaths.size === 0) {
    return {
      documents: options.documents,
      userComponents: options.userComponents
    }
  }

  return {
    documents: updateEntities(options.documents, (document) => {
      if (document.contentType === 'text/plain') return document
      const source = rewriteDocumentReferences(document.source, changedPaths, document.contentType)
      return updateEntity(document, {
        source,
        updatedAt: source === document.source ? document.updatedAt : options.updatedAt
      })
    }),
    userComponents: updateEntities(options.userComponents, (component) => {
      const source = rewriteDocumentReferences(component.source, changedPaths)
      const previewSource = rewriteDocumentReferences(component.previewSource, changedPaths)
      return updateEntity(component, {
        previewSource,
        source,
        updatedAt:
          source === component.source && previewSource === component.previewSource
            ? component.updatedAt
            : options.updatedAt
      })
    })
  }
}

function rewriteDocumentReferences(
  source: string,
  changedPaths: ReadonlyMap<string, string>,
  contentType?: LiteWikiDocument['contentType']
): string {
  const rewriteImports = (text: string): string => {
    return rewriteModuleRequests(text, (request) => {
      if (request.attributes.resolver !== documentsImportResolverName) return null
      const next = changedPaths.get(request.specifier)
      const quote = text[request.specifierStart - 1]
      return next && quote ? next.replaceAll(quote, '\\' + quote) : null
    })
  }

  const rewriteJsxAttributes = (tag: string): string => {
    return tag.replace(
      /(\s(?:href|path)\s*=\s*)(['"])(.*?)\2/g,
      (match, prefix: string, quote: string, value: string) => {
        const target = movedTarget(value, changedPaths)
        if (target === null) return match
        const escaped = target.replaceAll('&', '&amp;').replaceAll(quote, quote === '"' ? '&quot;' : '&#39;')
        return prefix + quote + escaped + quote
      }
    )
  }

  const rewriteMarkup = (text: string) => {
    const markup =
      contentType === 'text/markdown'
        ? text
        : contentType === 'text/mdx'
          ? rewriteMdxModuleStatements(text, rewriteImports)
          : rewriteImports(text)
    return markup.replace(markdownMarkup, (match, _code, prefix?: string, destination?: string, tag?: string) => {
      if (tag && contentType !== 'text/markdown') return rewriteJsxAttributes(tag)
      if (!prefix || !destination) return match
      const wrapped = destination.startsWith('<')
      const target = movedTarget(wrapped ? destination.slice(1, -1) : destination, changedPaths)
      if (target === null) return match
      const escaped = target.replaceAll('<', '%3C').replaceAll('>', '%3E')
      return prefix + (/[\s()]/.test(escaped) ? '<' + escaped + '>' : escaped)
    })
  }

  if (contentType === undefined) return rewriteMarkup(source)

  let cursor = 0
  let result = ''
  for (const match of source.matchAll(fencedCode)) {
    result += rewriteMarkup(source.slice(cursor, match.index)) + match[0]
    cursor = match.index + match[0].length
  }
  return result + rewriteMarkup(source.slice(cursor))
}

function movedTarget(target: string, changedPaths: ReadonlyMap<string, string>): string | null {
  const hash = target.indexOf('#')
  const path = hash === -1 ? target : target.slice(0, hash)
  let next = changedPaths.get(path)
  if (next === undefined && path.includes('%')) {
    try {
      next = changedPaths.get(decodeURIComponent(path))
    } catch {
      return null
    }
  }
  return next === undefined ? null : next + (hash === -1 ? '' : target.slice(hash))
}
