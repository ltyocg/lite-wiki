import {compile, run} from '@mdx-js/mdx'
import {type ReactNode, startTransition, useDeferredValue, useEffect, useState} from 'react'
import {ErrorBoundary, type FallbackProps} from 'react-error-boundary'
import {useTranslation} from 'react-i18next'
import * as jsxRuntime from 'react/jsx-runtime'
import remarkGfm from 'remark-gfm'
import {createMdxComponents} from './mdx-components.tsx'
import {formatMdxError, formatMdxRuntimeError, injectRuntimePrelude, type MdxErrorDetails, prepareMdxSource} from './mdx-controlled-imports.ts'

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
                              openDocument
                            }: {
  format?: 'md' | 'mdx'
  source: string
  knownTitles: Set<string>
  loadingLabel?: string
  openDocument: (title: string) => void
}) {
  const {t} = useTranslation()
  const deferredSource = useDeferredValue(source)
  const [state, setState] = useState<MdxRendererState>({
    status: 'idle',
    Content: null
  })
  const [stableContent, setStableContent] = useState<MdxContentComponent | null>(null)
  const components = createMdxComponents({knownTitles, openDocument})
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

    void compileMarkup(deferredSource, components, format).then((module) => {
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
  }, [deferredSource, format])

  if (deferredSource.trim() === '') {
    return <p className="empty-copy">{t('emptyEntry')}</p>
  }

  if (state.status === 'error' && !state.Content) {
    return (
      <MdxErrorCard error={state.error}/>
    )
  }

  if (!state.Content) {
    return <div className="mdx-status-card">{effectiveLoadingLabel}</div>
  }

  const Content = state.Content
  const StableContent = stableContent

  return (
    <>
      {state.status === 'loading' ? (
        <div className="mdx-inline-status">{effectiveLoadingLabel}</div>
      ) : null}
      {state.status === 'error' ? (
        <MdxErrorCard error={state.error} titleOverride={t('mdxCompileFailedKeepPrevious')}/>
      ) : null}
      <ErrorBoundary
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
      </ErrorBoundary>
    </>
  )
}

function MdxErrorCard({error, titleOverride}: {
  error: MdxErrorDetails
  titleOverride?: string
}) {
  const {t} = useTranslation()
  return (
    <div className="mdx-status-card mdx-status-card-error">
      <strong>{titleOverride ?? error.title}</strong>
      <p className="mdx-error-message">{error.message}</p>
      {error.line ? (
        <p className="mdx-error-meta">
          {t('mdxErrorLine', {line: error.line})}
          {error.column ? t('mdxErrorColumn', {column: error.column}) : ''}
        </p>
      ) : null}
      {error.excerpt ? (
        <pre className="mdx-error-snippet">{error.excerpt}</pre>
      ) : null}
      {error.hint ? (
        <p className="mdx-error-hint">{error.hint}</p>
      ) : null}
    </div>
  )
}

async function compileMarkup(
  source: string,
  components: Record<string, unknown>,
  format: 'md' | 'mdx'
) {
  const prepared = format === 'mdx'
    ? prepareMdxSource(source)
    : {runtimePrelude: [], source}
  const compiled = await compile(prepared.source, {
    format,
    outputFormat: 'function-body',
    remarkPlugins: [remarkGfm]
  })
  const runtimeCode = injectRuntimePrelude(String(compiled), prepared.runtimePrelude)

  return run(runtimeCode, {
    ...jsxRuntime,
    _mdxControlled: components,
    baseUrl: import.meta.url
  } as typeof jsxRuntime & {
    _mdxControlled: Record<string, unknown>
    baseUrl: string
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
