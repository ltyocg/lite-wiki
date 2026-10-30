import {
  resolveDocumentReferencePath,
  parseDocumentReference,
  type LiteWikiDocument,
} from '@lite-wiki/document-organization/helpers'
import { createElement, type ComponentPropsWithoutRef, type MouseEvent } from 'react'

export function createMdxComponents({
                                      documents,
                                      openDocument,
                                      resolveResourceSrc,
                                    }: {
  documents: Pick<LiteWikiDocument, 'canonicalPath' | 'id' | 'parentId' | 'slug'>[]
  openDocument: (path: string) => void
  resolveResourceSrc?: (src: string) => string | null
}) {
  return {
    a({ children, href, ...props }: ComponentPropsWithoutRef<'a'>) {
      const target = decodeMdxTarget(href)
      const reference = parseDocumentReference(target)
      if (reference) {
        const resolvedPath = resolveDocumentReferencePath(target, documents) ?? reference.path
        return createElement(
          'a',
          {
            href: target,
            onClick(event: MouseEvent<HTMLAnchorElement>) {
              event.preventDefault()
              openDocument(resolvedPath)
            },
          },
          children,
        )
      }
      return createElement(
        'a',
        {
          ...props,
          href: target,
          target: isExternalTarget(target) ? '_blank' : undefined,
          rel: isExternalTarget(target) ? 'noreferrer' : undefined,
        },
        children,
      )
    },
    img(props: ComponentPropsWithoutRef<'img'>) {
      const { src, ...rest } = props
      const target = decodeMdxTarget(src)
      return createElement('img', { ...rest, src: resolveResourceSrc?.(target) ?? target })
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
