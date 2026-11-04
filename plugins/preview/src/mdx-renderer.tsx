import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from '@lite-wiki/wiki-domain/helpers'
import {
  type ReactNode,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'
import { useTranslation } from 'react-i18next'
import { createMdxComponents } from './mdx-components.ts'
import { formatMdxError, formatMdxRuntimeError, type MdxErrorDetails } from './mdx-controlled-imports.ts'
import {
  registerMdxPreviewErrorBoundary,
  unregisterMdxPreviewErrorBoundary
} from './preview-error-boundary-registry.ts'
import type { PreviewProvider } from './preview-provider.ts'

type MdxContentComponent = (props: { components?: Record<string, unknown> }) => ReactNode

type MdxRendererDocument = Pick<
  LiteWikiDocument,
  'canonicalPath' | 'contentType' | 'id' | 'parentId' | 'slug' | 'source' | 'title'
>

type MdxRendererState =
  | { status: 'idle' | 'loading'; Content: MdxContentComponent | null }
  | { status: 'ready'; Content: MdxContentComponent }
  | { status: 'error'; Content: MdxContentComponent | null; error: MdxErrorDetails }

export function MdxRenderer({
  documents,
  format = 'mdx',
  source,
  loadingLabel,
  openDocument,
  previewProvider,
  userComponents,
  userStyles,
  path,
  title
}: {
  documents: MdxRendererDocument[]
  format?: 'jsx' | 'md' | 'mdx'
  loadingLabel?: string
  openDocument: (path: string) => void
  previewProvider: PreviewProvider
  path: string
  source: string
  title: string
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}) {
  const { t } = useTranslation('@lite-wiki/preview')
  const [state, setState] = useState<MdxRendererState>({
    status: 'idle',
    Content: null
  })
  const [stableContent, setStableContent] = useState<MdxContentComponent | null>(null)
  const resolveResourceSrc = useCallback((src: string) => previewProvider.createResourceSrc(src), [previewProvider])
  const components = useMemo(
    () => createMdxComponents({ documents, openDocument, resolveResourceSrc }),
    [documents, openDocument, resolveResourceSrc]
  )
  const previewInput = useMemo(
    () => ({
      currentDocument: {
        contentType: format === 'md' ? ('text/markdown' as const) : ('text/mdx' as const),
        canonicalPath: path,
        source,
        title
      },
      documents,
      mdxComponents: components,
      previewProvider,
      userComponents,
      userStyles
    }),
    [components, documents, format, path, previewProvider, source, title, userComponents, userStyles]
  )
  const deferredPreview = useDeferredValue(previewInput)
  const deferredSource = deferredPreview.currentDocument.source
  const effectiveLoadingLabel = loadingLabel ?? t('@lite-wiki/preview:compilingMdx')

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

        const Content = module.default as MdxContentComponent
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
            error: formatMdxError(deferredSource, error, t)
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
    return <MdxErrorCard error={state.error} />
  }

  if (!state.Content) {
    return <div>{effectiveLoadingLabel}</div>
  }

  const Content = state.Content
  const StableContent = stableContent

  return (
    <>
      {state.status === 'error' ? (
        <MdxErrorCard error={state.error} titleOverride={t('@lite-wiki/preview:mdxCompileFailedKeepPrevious')} />
      ) : null}
      <MdxPreviewErrorBoundary
        resetKeys={[deferredSource]}
        fallbackRender={({ error }: FallbackProps) => (
          <>
            <MdxErrorCard
              error={formatMdxRuntimeError(deferredSource, error, t)}
              titleOverride={StableContent ? t('@lite-wiki/preview:mdxRuntimeFailedKeepPrevious') : undefined}
            />
            {StableContent ? <StableContent components={components} /> : null}
          </>
        )}
      >
        <Content components={components} />
        <MdxRenderSuccessReporter
          onRender={() => {
            setStableContent((currentContent: MdxContentComponent | null) =>
              currentContent === Content ? currentContent : Content
            )
          }}
        />
      </MdxPreviewErrorBoundary>
    </>
  )
}

/** 空条目提示；文案归 preview，跨插件使用时直接渲染本组件而不是引用 key。 */
export function EmptyEntryMessage() {
  const { t } = useTranslation('@lite-wiki/preview')
  return <p>{t('emptyEntry')}</p>
}

/** 预览错误卡；错误详情由 formatMdxError 产出，文案 key 归 preview。 */
export function MdxErrorCard({ error, titleOverride }: { error: MdxErrorDetails; titleOverride?: string }) {
  const { t } = useTranslation('@lite-wiki/preview')
  const meta = [
    error.line
      ? `${t('mdxErrorLine', { line: error.line })}${error.column ? t('mdxErrorColumn', { column: error.column }) : ''}`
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
  documents: MdxRendererDocument[]
  mdxComponents: Record<string, unknown>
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
    mdxComponents: options.mdxComponents,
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

function MdxRenderSuccessReporter({ onRender }: { onRender: () => void }) {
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

function MdxPreviewErrorBoundary({ children, fallbackRender, resetKeys }: MdxPreviewErrorBoundaryProps) {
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
