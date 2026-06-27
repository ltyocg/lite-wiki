import {compileEntityForPreview} from '$:/core/document-module-runtime.tsx'
import {formatMdxError, formatMdxRuntimeError, type MdxErrorDetails} from '$:/core/mdx-controlled-imports.ts'
import {MdxRenderer} from '$:/core/mdx-renderer.tsx'
import type {LiteWikiDocumentPath} from '$:/features/wiki/lib/wiki-paths.ts'
import {type ReactNode, startTransition, useDeferredValue, useEffect, useMemo, useState} from 'react'
import {ErrorBoundary, type FallbackProps} from 'react-error-boundary'
import {useTranslation} from 'react-i18next'
import {getLoadingLabel} from '../lib/wiki-content.ts'
import type {LiteWikiEntity, LiteWikiUserComponentEntity, LiteWikiUserStyleEntity} from '../types.ts'

const emptyMutedTextClassName = 'lw-empty-state'
const richTextContentClassName = 'lw-document'
const statusCardClassName = 'lw-status-card'
const errorStatusCardClassName = 'lw-status-card lw-status-card--error'
const statusCardTitleClassName = 'lw-status-card__title'
const statusCardMessageClassName = 'lw-status-card__message'
const errorMetaClassName = 'lw-error-meta'
const errorHintClassName = 'lw-error-hint'
const errorSnippetClassName = 'lw-error-snippet'
const stylePreviewCodeClassName = 'lw-document-plain'

type DocumentRendererProps = {
  entity: LiteWikiEntity
  knownDocumentPaths: Set<LiteWikiDocumentPath>
  loadingLabel?: string
  openDocument: (path: LiteWikiDocumentPath) => void
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}

type PreviewContentComponent = (props: { components?: Record<string, unknown> }) => ReactNode

type ComponentRendererState =
  | { status: 'idle' | 'loading'; Content: PreviewContentComponent | null }
  | { status: 'ready'; Content: PreviewContentComponent }
  | { status: 'error'; Content: PreviewContentComponent | null; error: MdxErrorDetails }

export function DocumentRenderer({
  entity,
  knownDocumentPaths,
  loadingLabel,
  openDocument,
  userComponents,
  userStyles,
}: DocumentRendererProps) {
  const { t } = useTranslation()
  if (entity.kind !== 'style' && entity.source.trim() === '') {
    return (
      <div className={richTextContentClassName}>
        <p className={emptyMutedTextClassName}>{t('emptyEntry')}</p>
      </div>
    )
  }

  return (
    <div className={richTextContentClassName}>
      {entity.kind === 'document' ? (
        <MdxRenderer
          format={entity.contentType === 'text/markdown' ? 'md' : 'mdx'}
          knownDocumentPaths={knownDocumentPaths}
          loadingLabel={loadingLabel ?? getLoadingLabel(t, entity.contentType)}
          openDocument={openDocument}
          path={entity.path}
          source={entity.source}
          title={entity.title}
          userComponents={userComponents}
          userStyles={userStyles}
        />
      ) : entity.kind === 'style' ? (
        <StyleRenderer entity={entity} />
      ) : (
        <ComponentRenderer
          entity={entity}
          loadingLabel={loadingLabel ?? getLoadingLabel(t, entity.contentType)}
          userComponents={userComponents}
          userStyles={userStyles}
        />
      )}
    </div>
  )
}

function StyleRenderer({
  entity,
}: {
  entity: Extract<LiteWikiEntity, { kind: 'style' }>
}) {
  const { t } = useTranslation()
  const localClassNames = useMemo(() => {
    const matches = entity.source.matchAll(/(^|[\s,{])\.([A-Za-z0-9_-]+)/gm)
    return [...new Set([...matches].map((match) => match[2]).filter(Boolean))]
  }, [entity.source])

  return (
    <div className={statusCardClassName}>
      <strong className={statusCardTitleClassName}>{entity.title}</strong>
      <p className={statusCardMessageClassName}>{t('stylePreviewSummary')}</p>
      {localClassNames.length > 0 ? (
        <p className={statusCardMessageClassName}>
          {t('stylePreviewClasses', { classes: localClassNames.join(', ') })}
        </p>
      ) : null}
      <pre className={stylePreviewCodeClassName}>{entity.source}</pre>
    </div>
  )
}

function ComponentRenderer({
  entity,
  loadingLabel,
  userComponents,
  userStyles,
}: {
  entity: Extract<LiteWikiEntity, { kind: 'component' }>
  loadingLabel: string
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}) {
  const deferredSource = useDeferredValue(entity.source)
  const componentContentType = entity.contentType
  const componentId = entity.id
  const componentPath = entity.path
  const componentTitle = entity.title
  const [state, setState] = useState<ComponentRendererState>({
    status: 'idle',
    Content: null,
  })
  const [stableContent, setStableContent] = useState<PreviewContentComponent | null>(null)

  useEffect(() => {
    if (deferredSource.trim() === '') {
      setState({ status: 'idle', Content: null })
      return
    }

    let cancelled = false

    startTransition(() => {
      setState((currentState) => ({
        status: 'loading',
        Content: currentState.Content,
      }))
    })

    void compileEntityForPreview({
      currentEntity: {
        contentType: componentContentType,
        id: componentId,
        kind: 'component',
        path: componentPath,
        source: deferredSource,
        title: componentTitle,
      },
      userComponents,
      userStyles,
    })
      .then((module) => {
        if (cancelled) return

        const Content = module.default as PreviewContentComponent
        startTransition(() => {
          setState({
            status: 'ready',
            Content,
          })
        })
      })
      .catch((error: unknown) => {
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
  }, [
    componentContentType,
    componentId,
    componentPath,
    componentTitle,
    deferredSource,
    userComponents,
    userStyles,
  ])

  if (state.status === 'error' && !state.Content) {
    return <MdxErrorCard error={state.error} />
  }

  if (!state.Content) {
    return <div className={statusCardClassName}>{loadingLabel}</div>
  }

  const Content = state.Content
  const StableContent = stableContent

  return (
    <>
      {state.status === 'error' ? <MdxErrorCard error={state.error} /> : null}
      <ErrorBoundary
        fallbackRender={({ error }: FallbackProps) => (
          <>
            <MdxErrorCard error={formatMdxRuntimeError(deferredSource, error)} />
            {StableContent ? <StableContent /> : null}
          </>
        )}
        resetKeys={[deferredSource]}
      >
        <Content />
        <RenderSuccessReporter
          onRender={() => {
            setStableContent((currentContent: PreviewContentComponent | null) =>
              currentContent === Content ? currentContent : Content,
            )
          }}
        />
      </ErrorBoundary>
    </>
  )
}

function MdxErrorCard({ error }: { error: MdxErrorDetails }) {
  const { t } = useTranslation()
  const meta = [
    error.line
      ? `${t('mdxErrorLine', { line: error.line })}${error.column ? t('mdxErrorColumn', { column: error.column }) : ''}`
      : null,
    error.origin,
  ].filter((value): value is string => Boolean(value))

  return (
    <div className={errorStatusCardClassName}>
      <strong className={statusCardTitleClassName}>{error.title}</strong>
      <p className={statusCardMessageClassName}>{error.message}</p>
      {meta.length > 0 ? <p className={errorMetaClassName}>{meta.join(' · ')}</p> : null}
      {error.excerpt ? <pre className={errorSnippetClassName}>{error.excerpt}</pre> : null}
      {error.hint ? <p className={errorHintClassName}>{error.hint}</p> : null}
    </div>
  )
}

function RenderSuccessReporter({ onRender }: { onRender: () => void }) {
  useEffect(() => {
    onRender()
  }, [onRender])

  return null
}
