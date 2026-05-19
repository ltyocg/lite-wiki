import type {ComponentPropsWithoutRef, ReactNode} from 'react'

export function createMdxComponents(options: {
  knownTitles: Set<string>
  openDocument: (title: string) => void
}) {
  const {knownTitles, openDocument} = options

  return {
    a({children, href, ...props}: ComponentPropsWithoutRef<'a'>) {
      const target = decodeMdxTarget(href)
      if (isInternalDocumentTarget(target)) {
        return (
          <button
            type="button"
            className="inline-link"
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
          className="inline-link"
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
        <aside className="mdx-callout" data-tone={tone}>
          {title ? <strong className="mdx-callout-title">{title}</strong> : null}
          <div className="mdx-callout-body">{children}</div>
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
          className="inline-link"
          data-missing={knownTitles.has(title) ? 'false' : 'true'}
          onClick={() => openDocument(title)}
        >
          {children ?? title}
        </button>
      )
    },
    TwoColumns({children}: {children?: ReactNode}) {
      return <section className="mdx-two-columns">{children}</section>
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
  if (target.startsWith('../')) return false
  return true
}
