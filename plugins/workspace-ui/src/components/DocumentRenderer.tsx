import type { LiteWikiDocument, LiteWikiEntity } from '@lite-wiki/document-organization/document-model.ts'
import type { ComponentPreviewNotice } from '@lite-wiki/preview/document-module-runtime.tsx'
import {
  formatMdxError,
  formatMdxRuntimeError,
  type MdxErrorDetails,
} from '@lite-wiki/preview/mdx-controlled-imports.ts'
import { MdxRenderer } from '@lite-wiki/preview/mdx-renderer.tsx'
import type { PreviewProvider } from '@lite-wiki/preview/preview-provider.ts'
import type { LiteWikiUserComponentEntity, LiteWikiUserStyleEntity } from '@lite-wiki/wiki-domain/types.ts'
import { getLoadingLabel } from '@lite-wiki/wiki-domain/wiki-content.ts'
import { type ReactNode, startTransition, useDeferredValue, useEffect, useState } from 'react'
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
      error: MdxErrorDetails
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
  userStyles,
}: DocumentRendererProps) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  if (entity.kind !== 'style' && entity.source.trim() === '') {
    return <p>{t('@lite-wiki/preview:emptyEntry')}</p>
  }

  return (
    <div>
      {entity.kind === 'document' ? (
        <article className={`${classes.markdownPreview} markdown-body`}>
          <MdxRenderer
            documents={documents}
            format={entity.contentType === 'text/markdown' ? 'md' : 'mdx'}
            loadingLabel={loadingLabel ?? getLoadingLabel(t, entity.contentType)}
            openDocument={openDocument}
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
  userStyles,
}: {
  entity: Extract<LiteWikiEntity, { kind: 'component' }>
  loadingLabel: string
  onComponentPreviewRequirementChange?: (required: boolean | null) => void
  previewProvider: PreviewProvider
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const deferredSource = useDeferredValue(entity.source)
  const componentContentType = entity.contentType
  const componentId = entity.id
  const componentPath = entity.path
  const componentTitle = entity.title
  const [state, setState] = useState<ComponentRendererState>({
    status: 'idle',
    Content: null,
    previewNotice: null,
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
        previewNotice: currentState.previewNotice,
      }))
    })

    const compilePreview = async () => {
      try {
        const module = await previewProvider.compileEntityForPreview({
          currentEntity: {
            contentType: componentContentType,
            id: componentId,
            kind: 'component',
            path: componentPath,
            previewSource: entity.previewSource,
            source: deferredSource,
            title: componentTitle,
          },
          userComponents,
          userStyles,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return

        const Content = module.default as PreviewContentComponent
        onComponentPreviewRequirementChange?.(module.componentHasParameters)
        startTransition(() => {
          setState({
            status: 'ready',
            Content,
            previewNotice: module.componentPreviewNotice,
          })
        })
      } catch (error: unknown) {
        if (controller.signal.aborted) return

        onComponentPreviewRequirementChange?.(null)
        startTransition(() => {
          setState((currentState) => ({
            status: 'error',
            Content: currentState.Content,
            error: formatMdxError(deferredSource, error, t),
            previewNotice: currentState.previewNotice,
          }))
        })
      }
    }
    void compilePreview()
    return () => controller.abort()
  }, [
    componentContentType,
    componentId,
    componentPath,
    componentTitle,
    deferredSource,
    entity.previewSource,
    onComponentPreviewRequirementChange,
    previewProvider,
    t,
    userComponents,
    userStyles,
  ])

  if (state.status === 'error' && !state.Content) {
    return <MdxErrorCard error={state.error} />
  }

  if (!state.Content) {
    return <div>{loadingLabel}</div>
  }

  const Content = state.Content
  const StableContent = stableContent

  return (
    <>
      {state.status === 'error' ? <MdxErrorCard error={state.error} /> : null}
      {state.previewNotice ? <ComponentPreviewHintCard notice={state.previewNotice} /> : null}
      <ErrorBoundary
        fallbackRender={({ error }: FallbackProps) => (
          <>
            <MdxErrorCard error={formatMdxRuntimeError(deferredSource, error, t)} />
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

function ComponentPreviewHintCard({ notice }: { notice: Exclude<ComponentPreviewNotice, null> }) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const title =
    notice.reason === 'invalid'
      ? t('@lite-wiki/preview:componentPreviewInvalidTitle')
      : t('@lite-wiki/preview:componentPreviewMissingTitle')
  const message =
    notice.reason === 'invalid'
      ? t('@lite-wiki/preview:componentPreviewInvalidMessage')
      : t('@lite-wiki/preview:componentPreviewMissingMessage')

  return (
    <div>
      <strong>{title}</strong>
      <p>{message}</p>
    </div>
  )
}

function MdxErrorCard({ error }: { error: MdxErrorDetails }) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const meta = [
    error.line
      ? `${t('@lite-wiki/preview:mdxErrorLine', { line: error.line })}${error.column ? t('@lite-wiki/preview:mdxErrorColumn', { column: error.column }) : ''}`
      : null,
    error.origin,
  ].filter((value): value is string => Boolean(value))

  return (
    <div>
      <strong>{error.title}</strong>
      <p>{error.message}</p>
      {meta.length > 0 ? <p>{meta.join(' · ')}</p> : null}
      {error.excerpt ? <pre>{error.excerpt}</pre> : null}
      {error.hint ? <p>{error.hint}</p> : null}
    </div>
  )
}

function RenderSuccessReporter({ onRender }: { onRender: () => void }) {
  useEffect(() => {
    onRender()
  }, [onRender])

  return null
}
