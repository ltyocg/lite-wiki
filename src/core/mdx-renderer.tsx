import {compile, run} from '@mdx-js/mdx'
import type {ReactNode} from 'react'
import {startTransition, useDeferredValue, useEffect, useState} from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import remarkGfm from 'remark-gfm'
import {createMdxComponents} from './mdx-components.tsx'
import {formatMdxError, injectRuntimePrelude, type MdxErrorDetails, prepareMdxSource} from './mdx-controlled-imports.ts'

type MdxContentComponent = (props: {
  components?: Record<string, unknown>
}) => ReactNode

type MdxRendererState
  = {status: 'idle' | 'loading'; Content: MdxContentComponent | null}
  | {status: 'ready'; Content: MdxContentComponent}
  | {status: 'error'; Content: MdxContentComponent | null; error: MdxErrorDetails}

export function MdxRenderer({
  format = 'mdx',
  source,
  knownTitles,
  loadingLabel = '正在编译 MDX…',
  openDocument,
}: {
  format?: 'md' | 'mdx'
  source: string
  knownTitles: Set<string>
  loadingLabel?: string
  openDocument: (title: string) => void
}) {
  const deferredSource = useDeferredValue(source)
  const [state, setState] = useState<MdxRendererState>({
    status: 'idle',
    Content: null,
  })
  const components = createMdxComponents({knownTitles, openDocument})

  useEffect(() => {
    if (deferredSource.trim() === '') {
      setState({
        status: 'idle',
        Content: null,
      })
      return
    }

    let cancelled = false

    startTransition(() => {
      setState((currentState) => ({
        status: 'loading',
        Content: currentState.Content,
      }))
    })

    void compileMarkup(deferredSource, components, format).then((module) => {
      if (cancelled) return

      const Content = module.default as MdxContentComponent
      startTransition(() => {
        setState({
          status: 'ready',
          Content,
        })
      })
    }).catch((error: unknown) => {
      if (cancelled) return

      startTransition(() => {
        setState((currentState) => ({
          status: 'error',
          Content: currentState.Content,
          error: formatMdxError(deferredSource, error),
        }))
      })
    })

    return () => {
      cancelled = true
    }
  }, [deferredSource, format])

  if (deferredSource.trim() === '') {
    return <p className="empty-copy">这篇文档还是空的。</p>
  }

  if (state.status === 'error' && !state.Content) {
    return (
      <MdxErrorCard error={state.error}/>
    )
  }

  if (!state.Content) {
    return <div className="mdx-status-card">{loadingLabel}</div>
  }

  const Content = state.Content

  return (
    <>
      {state.status === 'loading' ? (
        <div className="mdx-inline-status">{loadingLabel}</div>
      ) : null}
      {state.status === 'error' ? (
        <MdxErrorCard error={state.error} titleOverride="MDX 编译失败，已保留上一次可用结果"/>
      ) : null}
      <Content components={components}/>
    </>
  )
}

function MdxErrorCard({error, titleOverride}: {
  error: MdxErrorDetails
  titleOverride?: string
}) {
  return (
    <div className="mdx-status-card mdx-status-card-error">
      <strong>{titleOverride ?? error.title}</strong>
      <p className="mdx-error-message">{error.message}</p>
      {error.line ? (
        <p className="mdx-error-meta">
          第 {error.line} 行
          {error.column ? `，第 ${error.column} 列` : ''}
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
  format: 'md' | 'mdx',
) {
  const prepared = format === 'mdx'
    ? prepareMdxSource(source)
    : {runtimePrelude: [], source}
  const compiled = await compile(prepared.source, {
    format,
    outputFormat: 'function-body',
    remarkPlugins: [remarkGfm],
  })
  const runtimeCode = injectRuntimePrelude(String(compiled), prepared.runtimePrelude)

  return run(runtimeCode, {
    ...jsxRuntime,
    _mdxControlled: components,
    baseUrl: import.meta.url,
  } as typeof jsxRuntime & {
    _mdxControlled: Record<string, unknown>
    baseUrl: string
  })
}
