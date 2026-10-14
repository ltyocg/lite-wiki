import type { ComponentPropsWithoutRef } from 'react'
import { resolveDocumentReferencePath } from '../wiki-domain/document-links.ts'
import type { LiteWikiDocument } from '../wiki-domain/types.ts'
import { type LiteWikiDocumentPath, parseDocumentReference } from '../wiki-domain/wiki-paths.ts'

export function createMdxComponents({
  documents,
  openDocument,
}: {
  documents: Pick<LiteWikiDocument, 'canonicalPath' | 'id' | 'parentId' | 'slug'>[]
  openDocument: (path: LiteWikiDocumentPath) => void
}) {
  return {
    a({ children, href, ...props }: ComponentPropsWithoutRef<'a'>) {
      const target = decodeMdxTarget(href)
      const documentReference = parseDocumentReference(target)
      if (documentReference) {
        const resolvedPath = resolveDocumentReferencePath(target, documents) ?? documentReference.path
        return (
          <a
            href={target}
            onClick={(event) => {
              event.preventDefault()
              openDocument(resolvedPath)
            }}
          >
            {children}
          </a>
        )
      }
      return (
        <a
          {...props}
          href={target}
          target={isExternalTarget(target) ? '_blank' : undefined}
          rel={isExternalTarget(target) ? 'noreferrer' : undefined}
        >
          {children}
        </a>
      )
    },
  }
}

function decodeMdxTarget(target: string | undefined): string {
  if (!target) return ''
  try {
    return decodeURIComponent(target)
  } catch {
    return target
  }
}

function isExternalTarget(target: string): boolean {
  return /^(https?:\/\/|mailto:|tel:)/i.test(target)
}
