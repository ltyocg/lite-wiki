import { resolveDocumentReferencePath } from '@lite-wiki/document-organization/document-links.ts'
import type { LiteWikiDocument } from '@lite-wiki/document-organization/document-model.ts'
import { parseDocumentReference } from '@lite-wiki/document-organization/document-paths.ts'
import type { ComponentPropsWithoutRef } from 'react'

export function createMdxComponents({
  documents,
  openDocument,
  resolveResourceSrc,
}: {
  documents: Pick<LiteWikiDocument, 'canonicalPath' | 'id' | 'parentId' | 'slug'>[]
  openDocument: (path: string) => void
  /** 把 Markdown 图片等资源引用解析成 URL；资源不存在时返回 null。 */
  resolveResourceSrc?: (src: string) => string | null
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
    img(props: ComponentPropsWithoutRef<'img'>) {
      return <ResourceImage {...props} resolveResourceSrc={resolveResourceSrc} />
    },
  }
}

/** Markdown 图片的 src 是资源 ID；解析是同步纯函数，首帧就渲染最终 URL，失败则保留原始 src。 */
function ResourceImage({
  resolveResourceSrc,
  src,
  ...props
}: ComponentPropsWithoutRef<'img'> & { resolveResourceSrc?: (src: string) => string | null }) {
  const target = decodeMdxTarget(src)
  const resolvedSrc = resolveResourceSrc?.(target) ?? target
  return <img {...props} src={resolvedSrc} />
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
