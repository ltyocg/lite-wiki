import {clsx} from 'clsx'
import type {ComponentPropsWithoutRef, ReactNode} from 'react'

const contentLinkClassName = 'lw-content-link'

export function createMdxComponents({knownTitles, openDocument}: {
  knownTitles: Set<string>
  openDocument: (title: string) => void
}) {
  const calloutToneClassNames = {
    info: 'lw-callout--info',
    success: 'lw-callout--success',
    warn: 'lw-callout--warn',
    danger: 'lw-callout--danger',
  } satisfies Record<'info' | 'success' | 'warn' | 'danger', string>

  return {
    a({children, href, ...props}: ComponentPropsWithoutRef<'a'>) {
      const target = decodeMdxTarget(href)
      if (isInternalDocumentTarget(target)) {
        return (
          <button
            type="button"
            className={contentLinkClassName}
            data-missing={knownTitles.has(target) ? 'false' : 'true'}
            onClick={() => openDocument(target)}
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
    StoryLink({children, title}: {
      children?: ReactNode
      title: string
    }) {
      return (
        <button
          type="button"
          className={contentLinkClassName}
          data-missing={knownTitles.has(title) ? 'false' : 'true'}
          onClick={() => openDocument(title)}
        >
          {children ?? title}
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

function isInternalDocumentTarget(target: string): boolean {
  if (target === '') return false
  if (isExternalTarget(target)) return false
  if (target.startsWith('#')) return false
  if (target.startsWith('/')) return false
  if (target.startsWith('./')) return false
  return !target.startsWith('../');
}
