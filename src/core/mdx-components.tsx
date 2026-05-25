import {clsx} from 'clsx'
import type {ComponentPropsWithoutRef, ReactNode} from 'react'

const contentLinkClassName = clsx(
  'inline-flex items-center gap-1 break-words rounded-md border border-transparent px-1 py-0.5 font-medium transition',
  'text-sky-700 hover:bg-sky-100/70 hover:text-sky-900',
  'dark:text-sky-300 dark:hover:bg-sky-500/10 dark:hover:text-sky-100',
  'data-[missing=true]:text-rose-600 dark:data-[missing=true]:text-rose-300',
)

export function createMdxComponents({knownTitles, openDocument}: {
  knownTitles: Set<string>
  openDocument: (title: string) => void
}) {
  const calloutToneClassNames = {
    info: 'border-sky-200 bg-sky-50/90 dark:border-sky-900/60 dark:bg-sky-950/30',
    success: 'border-emerald-200 bg-emerald-50/90 dark:border-emerald-900/60 dark:bg-emerald-950/30',
    warn: 'border-amber-200 bg-amber-50/90 dark:border-amber-900/60 dark:bg-amber-950/30',
    danger: 'border-rose-200 bg-rose-50/90 dark:border-rose-900/60 dark:bg-rose-950/30',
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
            'rounded-2xl border p-4',
            calloutToneClassNames[tone],
          )}
        >
          {title ? <strong className="mb-1.5 block font-semibold text-slate-950 dark:text-slate-50">{title}</strong> : null}
          <div className="[&>:first-child]:mt-0 [&>:last-child]:mb-0">{children}</div>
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
      return <section className="grid gap-4 md:grid-cols-2">{children}</section>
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
