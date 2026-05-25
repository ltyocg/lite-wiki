import {type ReactNode, startTransition, useDeferredValue, useEffect, useMemo, useRef, useState} from 'react'
import {ErrorBoundary, type FallbackProps} from 'react-error-boundary'
import {useTranslation} from 'react-i18next'
import type {LiteWikiDocument} from '../features/wiki/types.ts'
import {registerMdxPreviewErrorBoundary, unregisterMdxPreviewErrorBoundary} from './caught-error-registry.ts'
import {compileDocumentForPreview} from './document-module-runtime.tsx'
import {createMdxComponents} from './mdx-components.tsx'
import {formatMdxError, formatMdxRuntimeError, type MdxErrorDetails} from './mdx-controlled-imports.ts'

const emptyMutedTextClassName = 'text-sm text-slate-500 dark:text-slate-400'
const statusCardClassName = [
  'rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-slate-600',
  'dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300',
].join(' ')
const errorStatusCardClassName = [
  statusCardClassName,
  'border-rose-200 bg-rose-50/90 text-rose-700',
  'dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200',
].join(' ')
const statusCardTitleClassName = 'mb-2 block text-slate-950 dark:text-slate-50'
const inlineStatusClassName = '-mt-1.5 text-sm text-slate-500 dark:text-slate-400'
const errorMetaClassName = 'mt-2 text-sm text-rose-600 dark:text-rose-300'
const errorHintClassName = [
  'mt-2 rounded-xl bg-rose-100/80 px-3 py-2 text-rose-800',
  'dark:bg-rose-950/50 dark:text-rose-100',
].join(' ')
const errorSnippetClassName = 'mt-2.5 whitespace-pre-wrap break-words rounded-xl bg-slate-950 px-3.5 py-3 text-[0.84rem] leading-6 text-slate-100'

type MdxContentComponent = (props: {
  components?: Record<string, unknown>
}) => ReactNode

type MdxRendererState
  = { status: 'idle' | 'loading'; Content: MdxContentComponent | null }
  | { status: 'ready'; Content: MdxContentComponent }
  | { status: 'error'; Content: MdxContentComponent | null; error: MdxErrorDetails }

export function MdxRenderer({
                              format = 'mdx',
                              source,
                              knownTitles,
                              loadingLabel,
                              openDocument,
                              documents,
                              title,
                            }: {
  format?: 'jsx' | 'md' | 'mdx'
  source: string
  knownTitles: Set<string>
  loadingLabel?: string
  openDocument: (title: string) => void
  documents: Pick<LiteWikiDocument, 'contentType' | 'text' | 'title'>[]
  title: string
}) {
  const {t} = useTranslation()
  const deferredSource = useDeferredValue(source)
  const [state, setState] = useState<MdxRendererState>({
    status: 'idle',
    Content: null
  })
  const [stableContent, setStableContent] = useState<MdxContentComponent | null>(null)
  const components = useMemo(
    () => createMdxComponents({knownTitles, openDocument}),
    [knownTitles, openDocument],
  )
  const effectiveLoadingLabel = loadingLabel ?? t('compilingMdx')

  useEffect(() => {
    if (deferredSource.trim() === '') {
      setState({
        status: 'idle',
        Content: null
      })
      return
    }

    let cancelled = false

    startTransition(() => {
      setState((currentState) => ({
        status: 'loading',
        Content: currentState.Content
      }))
    })

    void compileMarkup({
      components,
      currentDocument: {
        contentType: format === 'jsx'
          ? 'text/jsx'
          : format === 'md'
            ? 'text/markdown'
            : 'text/mdx',
        text: deferredSource,
        title,
      },
      documents,
    }).then((module) => {
      if (cancelled) return

      const Content = module.default as MdxContentComponent
      startTransition(() => {
        setState({
          status: 'ready',
          Content
        })
      })
    }).catch((error: unknown) => {
      if (cancelled) return

      startTransition(() => {
        setState((currentState) => ({
          status: 'error',
          Content: currentState.Content,
          error: formatMdxError(deferredSource, error)
        }))
      })
    })

    return () => {
      cancelled = true
    }
  }, [components, deferredSource, documents, format, title])

  if (deferredSource.trim() === '') {
    return <p className={emptyMutedTextClassName}>{t('emptyEntry')}</p>
  }

  if (state.status === 'error' && !state.Content) {
    return (
      <MdxErrorCard error={state.error}/>
    )
  }

  if (!state.Content) {
    return <div className={statusCardClassName}>{effectiveLoadingLabel}</div>
  }

  const Content = state.Content
  const StableContent = stableContent

  return (
    <>
      {state.status === 'loading' ? (
        <div className={inlineStatusClassName}>{effectiveLoadingLabel}</div>
      ) : null}
      {state.status === 'error' ? (
        <MdxErrorCard error={state.error} titleOverride={t('mdxCompileFailedKeepPrevious')}/>
      ) : null}
      <MdxPreviewErrorBoundary
        resetKeys={[deferredSource]}
        fallbackRender={({error}: FallbackProps) => (
          <>
            <MdxErrorCard
              error={formatMdxRuntimeError(deferredSource, error)}
              titleOverride={StableContent ? t('mdxRuntimeFailedKeepPrevious') : undefined}
            />
            {StableContent ? <StableContent components={components}/> : null}
          </>
        )}
      >
        <Content components={components}/>
        <MdxRenderSuccessReporter
          onRender={() => {
            setStableContent((currentContent: MdxContentComponent | null) => (
              currentContent === Content ? currentContent : Content
            ))
          }}
        />
      </MdxPreviewErrorBoundary>
    </>
  )
}

function MdxErrorCard({error, titleOverride}: {
  error: MdxErrorDetails
  titleOverride?: string
}) {
  const {t} = useTranslation()
  const meta = [
    error.line
      ? `${t('mdxErrorLine', {line: error.line})}${error.column ? t('mdxErrorColumn', {column: error.column}) : ''}`
      : null,
    error.origin,
  ].filter((value): value is string => Boolean(value))

  return (
    <div className={errorStatusCardClassName}>
      <strong className={statusCardTitleClassName}>{titleOverride ?? error.title}</strong>
      <p className="mt-2">{error.message}</p>
      {meta.length > 0 ? (
        <p className={errorMetaClassName}>{meta.join(' · ')}</p>
      ) : null}
      {error.excerpt ? (
        <pre className={errorSnippetClassName}>{error.excerpt}</pre>
      ) : null}
      {error.hint ? (
        <p className={errorHintClassName}>{error.hint}</p>
      ) : null}
    </div>
  )
}

async function compileMarkup(options: {
  components: Record<string, unknown>
  currentDocument: Pick<LiteWikiDocument, 'contentType' | 'text' | 'title'>
  documents: Pick<LiteWikiDocument, 'contentType' | 'text' | 'title'>[]
}) {
  return compileDocumentForPreview({
    controlledComponents: options.components,
    currentDocument: options.currentDocument,
    documents: options.documents,
  })
}

function MdxRenderSuccessReporter({onRender}: {
  onRender: () => void
}) {
  useEffect(() => {
    onRender()
  }, [onRender])

  return null
}

type MdxPreviewErrorBoundaryProps = {
  children: ReactNode
  fallbackRender: (props: FallbackProps) => ReactNode
  resetKeys?: unknown[]
}

function MdxPreviewErrorBoundary({children, fallbackRender, resetKeys}: MdxPreviewErrorBoundaryProps) {
  const registeredBoundaryRef = useRef<InstanceType<typeof ErrorBoundary> | null>(null)

  return (
    <ErrorBoundary
      fallbackRender={fallbackRender}
      resetKeys={resetKeys}
      ref={(instance) => {
        if (registeredBoundaryRef.current === instance) return

        unregisterMdxPreviewErrorBoundary(registeredBoundaryRef.current)
        registeredBoundaryRef.current = instance
        registerMdxPreviewErrorBoundary(instance)
      }}
    >
      {children}
    </ErrorBoundary>
  )
}
