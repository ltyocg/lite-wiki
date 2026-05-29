import {type LiteWikiDocumentPath, parseDocumentReference} from '$:/features/wiki/lib/wiki-paths.ts'
import {clsx} from 'clsx'
import type {ComponentPropsWithoutRef, ReactNode} from 'react'

const contentLinkClassName = 'lw-content-link'

export function createMdxComponents({knownDocumentPaths, openDocument}: {
  knownDocumentPaths: Set<LiteWikiDocumentPath>
  openDocument: (path: LiteWikiDocumentPath) => void
}) {
  const calloutToneClassNames = {
    danger: 'lw-callout--danger',
    info: 'lw-callout--info',
    success: 'lw-callout--success',
    warn: 'lw-callout--warn',
  } satisfies Record<'info' | 'success' | 'warn' | 'danger', string>

  return {
    a({children, href, ...props}: ComponentPropsWithoutRef<'a'>) {
      const target = decodeMdxTarget(href)
      const documentReference = parseDocumentReference(target)

      if (documentReference) {
        return (
          <button
            type="button"
            className={contentLinkClassName}
            data-missing={knownDocumentPaths.has(documentReference.path) ? 'false' : 'true'}
            onClick={() => openDocument(documentReference.path)}
          >
            {children}
          </button>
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
    Callout({children, title, tone = 'info'}: {
      children?: ReactNode
      title?: string
      tone?: 'info' | 'success' | 'warn' | 'danger'
    }) {
      return (
        <aside
          className={clsx(
            'lw-callout',
            calloutToneClassNames[tone],
          )}
        >
          {title ? <strong className="lw-callout__title">{title}</strong> : null}
          <div className="lw-callout__body">{children}</div>
        </aside>
      )
    },
    StoryLink({children, path}: {
      children?: ReactNode
      path: LiteWikiDocumentPath
    }) {
      return (
        <button
          type="button"
          className={contentLinkClassName}
          data-missing={knownDocumentPaths.has(path) ? 'false' : 'true'}
          onClick={() => openDocument(path)}
        >
          {children ?? path}
        </button>
      )
    },
    TwoColumns({children}: {children?: ReactNode}) {
      return <section className="lw-two-columns">{children}</section>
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
