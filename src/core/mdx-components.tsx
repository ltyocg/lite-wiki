import {resolveDocumentReferencePath} from '$:/features/wiki/lib/document-links.ts'
import {type LiteWikiDocumentPath, parseDocumentReference} from '$:/features/wiki/lib/wiki-paths.ts'
import type {LiteWikiDocument} from '$:/features/wiki/types.ts'
import type {ComponentPropsWithoutRef} from 'react'

export function createMdxComponents({
  documents,
  openDocument,
}: {
  documents: Pick<LiteWikiDocument, 'parent' | 'path'>[]
  openDocument: (path: LiteWikiDocumentPath) => void
}) {
  return {
    a({ children, href, ...props }: ComponentPropsWithoutRef<'a'>) {
      const target = decodeMdxTarget(href)
      const documentReference = parseDocumentReference(target)
      if (documentReference) {
        const resolvedPath = resolveDocumentReferencePath(documentReference.path, documents) ?? documentReference.path
        return (
          <a href="#" onClick={() => openDocument(resolvedPath)}>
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
