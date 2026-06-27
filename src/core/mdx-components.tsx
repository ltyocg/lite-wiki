import {type LiteWikiDocumentPath, parseDocumentReference} from '$:/features/wiki/lib/wiki-paths.ts'
import type {ComponentPropsWithoutRef} from 'react'

const contentLinkClassName = 'lw-content-link'

export function createMdxComponents({
  knownDocumentPaths,
  openDocument,
}: {
  knownDocumentPaths: Set<LiteWikiDocumentPath>
  openDocument: (path: LiteWikiDocumentPath) => void
}) {
  return {
    a({ children, href, ...props }: ComponentPropsWithoutRef<'a'>) {
      const target = decodeMdxTarget(href)
      const documentReference = parseDocumentReference(target)

      if (documentReference) {
        return (
          <a
            className={contentLinkClassName}
            href="#"
            data-missing={knownDocumentPaths.has(documentReference.path) ? 'false' : 'true'}
            onClick={() => openDocument(documentReference.path)}
          >
            {children}
          </a>
        )
      }

      return (
        <a
          {...props}
          className={contentLinkClassName}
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
