import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from '@lite-wiki/wiki-domain/helpers'
import { type ReactNode, startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'
import { useTranslation } from 'react-i18next'
import { registerPreviewErrorBoundary, unregisterPreviewErrorBoundary } from './preview-error-boundary-registry.ts'
import { formatPreviewError, formatPreviewRuntimeError, type PreviewErrorDetails } from './preview-error-format.ts'
import type { PreviewProvider } from './preview-provider.ts'

type PreviewContentComponent = (props: { components?: Record<string, unknown> }) => ReactNode

type PreviewRendererDocument = Pick<
  LiteWikiDocument,
  'canonicalPath' | 'contentType' | 'id' | 'parentId' | 'slug' | 'source' | 'title'
>

type PreviewRendererState =
  | { status: 'idle' | 'loading'; Content: PreviewContentComponent | null }
  | { status: 'ready'; Content: PreviewContentComponent }
  | { status: 'error'; Content: PreviewContentComponent | null; error: PreviewErrorDetails }

export function PreviewRenderer({
                                  components,
                                  contentType,
  documents,
  source,
  loadingLabel,
  previewProvider,
  userComponents,
  userStyles,
  path,
  title
}: {
  /** 文档实体的 contentType；由调用方提供，具体编译由对应内容类型的 handler 插件完成。 */
  contentType: LiteWikiDocument['contentType']
  /** 文档渲染的默认 components；由调用方提供（如 MDX 文档的 a/img 组件映射），透传给编译产物。 */
  components: Record<string, unknown>
  documents: PreviewRendererDocument[]
  loadingLabel?: string
  previewProvider: PreviewProvider
  path: string
  source: string
  title: string
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const [state, setState] = useState<PreviewRendererState>({
    status: 'idle',
    Content: null
  })
  const [stableContent, setStableContent] = useState<PreviewContentComponent | null>(null)
  const previewInput = useMemo(
    () => ({
      currentDocument: {
        contentType,
        canonicalPath: path,
        source,
        title
      },
      defaultComponents: components,
      documents,
      previewProvider,
      userComponents,
      userStyles
    }),
    [components, contentType, documents, path, previewProvider, source, title, userComponents, userStyles]
  )
  const deferredPreview = useDeferredValue(previewInput)
  const deferredSource = deferredPreview.currentDocument.source
  const effectiveLoadingLabel = loadingLabel ?? t('@lite-wiki/workspace-ui:compilingContent')

  useEffect(() => {
    if (deferredSource.trim() === '') {
      setState({
        status: 'idle',
        Content: null
      })
      return
    }

    const controller = new AbortController()

    startTransition(() => {
      setState((currentState) => ({
        status: 'loading',
        Content: currentState.Content
      }))
    })

    const compilePreview = async () => {
      try {
        const module = await compileMarkup({
          ...deferredPreview,
          signal: controller.signal
        })
        if (controller.signal.aborted) return

        const Content = module.default as PreviewContentComponent
        startTransition(() => {
          setState({
            status: 'ready',
            Content
          })
        })
      } catch (error: unknown) {
        if (controller.signal.aborted) return

        startTransition(() => {
          setState((currentState) => ({
            status: 'error',
            Content: currentState.Content,
            error: formatPreviewError(deferredSource, error, t)
          }))
        })
      }
    }
    void compilePreview()

    return () => {
      controller.abort()
    }
  }, [deferredPreview, deferredSource, t])

  if (deferredSource.trim() === '') {
    return <EmptyEntryMessage/>
  }

  if (state.status === 'error' && !state.Content) {
    return <PreviewErrorCard error={state.error}/>
  }

  if (!state.Content) {
    return <div>{effectiveLoadingLabel}</div>
  }

  const Content = state.Content
  const StableContent = stableContent

  return (
    <>
      {state.status === 'error' ? (
        <PreviewErrorCard error={state.error} titleOverride={t('@lite-wiki/workspace-ui:compileFailedKeepPrevious')}/>
      ) : null}
      <PreviewErrorBoundary
        resetKeys={[deferredSource]}
        fallbackRender={({ error }: FallbackProps) => (
          <>
            <PreviewErrorCard
              error={formatPreviewRuntimeError(deferredSource, error, t)}
              titleOverride={StableContent ? t('@lite-wiki/workspace-ui:runtimeFailedKeepPrevious') : undefined}
            />
            {StableContent ? <StableContent components={components} /> : null}
          </>
        )}
      >
        <Content components={components} />
        <PreviewRenderSuccessReporter
          onRender={() => {
            setStableContent((currentContent: PreviewContentComponent | null) =>
              currentContent === Content ? currentContent : Content
            )
          }}
        />
      </PreviewErrorBoundary>
    </>
  )
}

/** 空条目提示；文案归 preview，跨插件使用时直接渲染本组件而不是引用 key。 */
export function EmptyEntryMessage() {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  return <p>{t('emptyEntry')}</p>
}

/** 预览错误卡；错误详情由 formatPreviewError 产出，文案 key 归 preview。 */
export function PreviewErrorCard({ error, titleOverride }: { error: PreviewErrorDetails; titleOverride?: string }) {
  const { t } = useTranslation('@lite-wiki/workspace-ui')
  const meta = [
    error.line
      ? `${t('errorLine', { line: error.line })}${error.column ? t('errorColumn', { column: error.column }) : ''}`
      : null,
    error.origin
  ].filter((value): value is string => Boolean(value))

  return (
    <div>
      <strong>{titleOverride ?? error.title}</strong>
      <p>{error.message}</p>
      {meta.length > 0 ? <p>{meta.join(' · ')}</p> : null}
      {error.excerpt ? <pre>{error.excerpt}</pre> : null}
      {error.hint ? <p>{error.hint}</p> : null}
    </div>
  )
}

async function compileMarkup(options: {
  currentDocument: Pick<LiteWikiDocument, 'canonicalPath' | 'contentType' | 'source' | 'title'>
  defaultComponents: Record<string, unknown>
  documents: PreviewRendererDocument[]
  previewProvider: PreviewProvider
  signal?: AbortSignal
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}) {
  return options.previewProvider.compileEntityForPreview({
    currentEntity: {
      contentType: options.currentDocument.contentType,
      kind: 'document',
      path: options.currentDocument.canonicalPath,
      source: options.currentDocument.source,
      title: options.currentDocument.title
    },
    defaultComponents: options.defaultComponents,
    signal: options.signal,
    userComponents: options.userComponents,
    userDocuments: options.documents.map((document) => ({
      contentType: document.contentType,
      kind: 'document' as const,
      path: document.canonicalPath,
      source: document.source,
      title: document.title
    })),
    userStyles: options.userStyles
  })
}

function PreviewRenderSuccessReporter({ onRender }: { onRender: () => void }) {
  useEffect(() => {
    onRender()
  }, [onRender])

  return null
}

type PreviewErrorBoundaryProps = {
  children: ReactNode
  fallbackRender: (props: FallbackProps) => ReactNode
  resetKeys?: unknown[]
}

function PreviewErrorBoundary({ children, fallbackRender, resetKeys }: PreviewErrorBoundaryProps) {
  const registeredBoundaryRef = useRef<InstanceType<typeof ErrorBoundary> | null>(null)

  return (
    <ErrorBoundary
      fallbackRender={fallbackRender}
      resetKeys={resetKeys}
      ref={(instance) => {
        if (registeredBoundaryRef.current === instance) return

        unregisterPreviewErrorBoundary(registeredBoundaryRef.current)
        registeredBoundaryRef.current = instance
        registerPreviewErrorBoundary(instance)
      }}
    >
      {children}
    </ErrorBoundary>
  )
}
