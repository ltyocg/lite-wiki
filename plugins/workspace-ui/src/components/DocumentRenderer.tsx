import { createMdxComponents } from '@lite-wiki/mdx/components'
import type { ComponentPreviewNotice } from '@lite-wiki/preview/api'
import type { PreviewProvider } from '@lite-wiki/preview/provider'
import {
  EmptyEntryMessage,
  formatPreviewError,
  formatPreviewRuntimeError,
  PreviewErrorCard,
  type PreviewErrorDetails,
  PreviewRenderer
} from '@lite-wiki/preview/view'
import type {
  LiteWikiDocument,
  LiteWikiEntity,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from '@lite-wiki/wiki-domain/helpers'
import { getLoadingLabel } from '@lite-wiki/wiki-domain/helpers'
import { type ReactNode, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'
import { useTranslation } from 'react-i18next'
import classes from './DocumentRenderer.module.css'

type DocumentRendererProps = {
  documents: LiteWikiDocument[]
  entity: LiteWikiEntity
  loadingLabel?: string
  onComponentPreviewRequirementChange?: (required: boolean | null) => void
  openDocument: (path: string) => void
  previewProvider: PreviewProvider
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}

type PreviewContentComponent = (props: { components?: Record<string, unknown> }) => ReactNode

type ComponentRendererState =
  | {
      status: 'idle' | 'loading'
      Content: PreviewContentComponent | null
      previewNotice: ComponentPreviewNotice
    }
  | {
      status: 'ready'
      Content: PreviewContentComponent
      previewNotice: ComponentPreviewNotice
    }
  | {
      status: 'error'
      Content: PreviewContentComponent | null
  error: PreviewErrorDetails
      previewNotice: ComponentPreviewNotice
    }

export function DocumentRenderer({
  documents,
  entity,
  loadingLabel,
  onComponentPreviewRequirementChange,
  openDocument,
  previewProvider,
  userComponents,
  userStyles
}: DocumentRendererProps) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const resolveResourceSrc = useCallback((src: string) => previewProvider.createResourceSrc(src), [previewProvider])
  const mdxComponents = useMemo(
    () => createMdxComponents({ documents, openDocument, resolveResourceSrc }),
    [documents, openDocument, resolveResourceSrc]
  )
  if (entity.kind !== 'style' && entity.source.trim() === '') {
    return <EmptyEntryMessage/>
  }

  return (
    <div>
      {entity.kind === 'document' ? (
        <article className={`${classes.markdownPreview} markdown-body`}>
          <PreviewRenderer
            components={mdxComponents}
            contentType={entity.contentType}
            documents={documents}
            loadingLabel={loadingLabel ?? getLoadingLabel(t, entity.contentType)}
            previewProvider={previewProvider}
            path={entity.canonicalPath}
            source={entity.source}
            title={entity.title}
            userComponents={userComponents}
            userStyles={userStyles}
          />
        </article>
      ) : entity.kind === 'style' ? (
        <StyleRenderer entity={entity} />
      ) : (
        <ComponentRenderer
          entity={entity}
          loadingLabel={loadingLabel ?? getLoadingLabel(t, entity.contentType)}
          onComponentPreviewRequirementChange={onComponentPreviewRequirementChange}
          previewProvider={previewProvider}
          userComponents={userComponents}
          userStyles={userStyles}
        />
      )}
    </div>
  )
}

function StyleRenderer({ entity }: { entity: Extract<LiteWikiEntity, { kind: 'style' }> }) {
  return <pre>{entity.source}</pre>
}

function ComponentRenderer({
  entity,
  loadingLabel,
  onComponentPreviewRequirementChange,
  previewProvider,
  userComponents,
  userStyles
}: {
  entity: Extract<LiteWikiEntity, { kind: 'component' }>
  loadingLabel: string
  onComponentPreviewRequirementChange?: (required: boolean | null) => void
  previewProvider: PreviewProvider
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const componentContentType = entity.contentType
  const componentId = entity.id
  const componentPath = entity.path
  const componentTitle = entity.title
  const previewInput = useMemo(
    () => ({
      currentEntity: {
        contentType: componentContentType,
        id: componentId,
        kind: 'component' as const,
        path: componentPath,
        previewSource: entity.previewSource,
        source: entity.source,
        title: componentTitle
      },
      userComponents,
      userDocuments: [],
      userStyles
    }),
    [
      componentContentType,
      componentId,
      componentPath,
      componentTitle,
      entity.previewSource,
      entity.source,
      userComponents,
      userStyles
    ]
  )
  const deferredPreview = useDeferredValue(previewInput)
  const deferredSource = deferredPreview.currentEntity.source
  const [state, setState] = useState<ComponentRendererState>({
    status: 'idle',
    Content: null,
    previewNotice: null
  })
  const [stableContent, setStableContent] = useState<PreviewContentComponent | null>(null)

  useEffect(() => {
    if (deferredSource.trim() === '') {
      onComponentPreviewRequirementChange?.(null)
      setState({ status: 'idle', Content: null, previewNotice: null })
      return
    }

    const controller = new AbortController()
    onComponentPreviewRequirementChange?.(null)

    startTransition(() => {
      setState((currentState) => ({
        status: 'loading',
        Content: currentState.Content,
        previewNotice: currentState.previewNotice
      }))
    })

    const compilePreview = async () => {
      try {
        const module = await previewProvider.compileEntityForPreview({
          ...deferredPreview,
          signal: controller.signal
        })
        if (controller.signal.aborted) return

        const Content = module.default as PreviewContentComponent
        onComponentPreviewRequirementChange?.(module.componentHasParameters)
        startTransition(() => {
          setState({
            status: 'ready',
            Content,
            previewNotice: module.componentPreviewNotice
          })
        })
      } catch (error: unknown) {
        if (controller.signal.aborted) return

        onComponentPreviewRequirementChange?.(null)
        startTransition(() => {
          setState((currentState) => ({
            status: 'error',
            Content: currentState.Content,
            error: formatPreviewError(deferredSource, error, t),
            previewNotice: currentState.previewNotice
          }))
        })
      }
    }
    void compilePreview()
    return () => controller.abort()
  }, [deferredPreview, deferredSource, onComponentPreviewRequirementChange, previewProvider, t])

  if (state.status === 'error' && !state.Content) {
    return <PreviewErrorCard error={state.error}/>
  }

  if (!state.Content) {
    return <div>{loadingLabel}</div>
  }

  const Content = state.Content
  const StableContent = stableContent

  return (
    <>
      {state.status === 'error' ? <PreviewErrorCard error={state.error}/> : null}
      {state.previewNotice ? <ComponentPreviewHintCard notice={state.previewNotice} /> : null}
      <ErrorBoundary
        fallbackRender={({ error }: FallbackProps) => (
          <>
            <PreviewErrorCard error={formatPreviewRuntimeError(deferredSource, error, t)}/>
            {StableContent ? <StableContent /> : null}
          </>
        )}
        resetKeys={[deferredSource]}
      >
        <Content />
        <RenderSuccessReporter
          onRender={() => {
            setStableContent((currentContent: PreviewContentComponent | null) =>
              currentContent === Content ? currentContent : Content
            )
          }}
        />
      </ErrorBoundary>
    </>
  )
}

function ComponentPreviewHintCard({ notice }: { notice: Exclude<ComponentPreviewNotice, null> }) {
  const { t } = useTranslation()
  return (
    <div>
      <strong>{t(notice.translationTitleKey)}</strong>
      <p>{t(notice.translationKey)}</p>
    </div>
  )
}

function RenderSuccessReporter({ onRender }: { onRender: () => void }) {
  useEffect(() => {
    onRender()
  }, [onRender])

  return null
}
