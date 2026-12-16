import { MdxComponentsContext } from '@lite-wiki/mdx/components'
import { useApplicationHost } from '@lite-wiki/react/hooks'
import {
  type LiteWikiEntity,
  parseDocumentReference,
  resolveDocumentReferencePath,
  type WikiContent
} from '@lite-wiki/wiki-domain/helpers'
import {
  Component,
  type ComponentPropsWithoutRef,
  createContext,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { formatError, type Translate } from './content.ts'
import { DocumentHrefContext, pageHref } from './navigation.ts'
import type { LoadPage } from './page-loader.ts'
import styles from './reader.module.css'
import uiStyles from './wiki-ui.module.css'

type Result = {
  page: LiteWikiEntity
  wiki: WikiContent
  load: LoadPage
  controller: AbortController
  revision: number
} & ({ error: unknown } | { content: ReactNode })
const ImageSourceContext = createContext<(src: string) => string>((src) => src)
const mdxComponents = { a: ArticleLink, img: ArticleImage }

export function Reader({
  page,
  wiki,
  load,
  section,
  retainPreview = false,
  t
}: {
  page: LiteWikiEntity
  wiki: WikiContent
  load: LoadPage
  section: string | null
  retainPreview?: boolean
  t: Translate
}) {
  const { resourceStore } = useApplicationHost()
  const [result, setResult] = useState<Result>()
  const container = useRef<HTMLDivElement>(null)
  const imageCache = useRef(new Map<string, string>())
  const revision = useRef(0)
  const canCompile = page.kind !== 'style' && page.contentType !== 'text/plain' && !!page.source.trim()
  const current =
    canCompile &&
    result?.load === load &&
    !result.controller.signal.aborted &&
    ((result.page === page && result.wiki === wiki) || (retainPreview && result.page.id === page.id))
      ? result
      : undefined
  const displayedController = current?.controller
  const publish = useEffectEvent((next: Result) => {
    if (!next.controller.signal.aborted && next.page === page && next.wiki === wiki && next.load === load) {
      setResult(next)
    }
  })
  const cancelPending = useEffectEvent((controller: AbortController) => {
    if (controller !== displayedController) controller.abort()
  })

  useEffect(() => {
    if (!canCompile) return
    const controller = new AbortController()
    const request = { page, wiki, load, controller, revision: ++revision.current }
    void load(page, wiki, controller.signal).then(
      (content) => publish({ ...request, content }),
      (error: unknown) => publish({ ...request, error })
    )
    return () => cancelPending(controller)
  }, [canCompile, load, page, wiki])

  // 已显示的正文仍依赖当前模块和样式，等它被替换或卸载时再释放作用域。
  useLayoutEffect(() => () => displayedController?.abort(), [displayedController])

  useEffect(() => {
    imageCache.current.clear()
  }, [wiki])

  useEffect(() => {
    if (!section || !current) return
    const target = container.current?.querySelector('#' + CSS.escape(section))
    target?.scrollIntoView()
  }, [section, current])

  if (page.kind === 'style')
    return (
      <pre>
        <code>{page.source}</code>
      </pre>
    )
  if (page.contentType === 'text/plain' && page.source) return <div className={styles.plainText}>{page.source}</div>
  if (!page.source.trim()) return <p className={uiStyles.muted}>{t('emptyPage')}</p>
  if (!current)
    return (
      <p className={uiStyles.muted} role="status">
        {t('loading')}
      </p>
    )
  if ('error' in current) return <ContentError error={current.error} t={t} />

  const { page: renderedPage, wiki: renderedWiki } = current
  return (
    <div ref={container}>
      <RenderBoundary key={current.revision} t={t}>
        <DocumentHrefContext
          value={(path) => {
            if (path.startsWith('#')) return pageHref(renderedPage.id, decode(path.slice(1)))
            const target = decode(path)
            const reference = parseDocumentReference(target)
            if (!reference || target.startsWith('//') || target.startsWith('/')) return path
            const resolved = resolveDocumentReferencePath(target, renderedWiki.documents)
            const document = renderedWiki.documents.find((entry) => entry.canonicalPath === resolved)
            return pageHref(document?.id ?? reference.path, reference.fragment)
          }}
        >
          <ImageSourceContext
            value={(src) => {
              if (!src) return src
              const decoded = decode(src)
              const cached = imageCache.current.get(decoded)
              if (cached !== undefined) return cached
              const record = resourceStore.getResource(decoded)
              const resolved = record?.content.mimeType.startsWith('image/')
                ? 'data:' + record.content.mimeType + ';base64,' + record.content.data
                : src
              imageCache.current.set(decoded, resolved)
              return resolved
            }}
          >
            <MdxComponentsContext value={mdxComponents}>{current.content}</MdxComponentsContext>
          </ImageSourceContext>
        </DocumentHrefContext>
      </RenderBoundary>
    </div>
  )
}

function ArticleLink({ href, target, rel, ...props }: ComponentPropsWithoutRef<'a'>) {
  const resolveHref = use(DocumentHrefContext)
  const external = href && /^(?:https?:)?\/\//i.test(href)
  return (
    <a
      {...props}
      href={href ? resolveHref(href) : href}
      target={target ?? (external ? '_blank' : undefined)}
      rel={rel ?? (external ? 'noreferrer noopener' : undefined)}
    />
  )
}

function ArticleImage({ src, ...props }: ComponentPropsWithoutRef<'img'>) {
  const resolveSource = use(ImageSourceContext)
  return <img {...props} src={src ? resolveSource(src) : src} />
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function ContentError({ error, t }: { error: unknown; t: Translate }) {
  return (
    <div role="alert" className={uiStyles.error}>
      <strong>{t('renderError')}</strong>
      <p className={uiStyles.errorDetail}>{formatError(error, t)}</p>
    </div>
  )
}

export class RenderBoundary extends Component<{ children: ReactNode; t: Translate }, { error?: { value: unknown } }> {
  state: { error?: { value: unknown } } = {}

  static getDerivedStateFromError(error: unknown) {
    return { error: { value: error } }
  }

  render() {
    return this.state.error ? <ContentError error={this.state.error.value} t={this.props.t} /> : this.props.children
  }
}
