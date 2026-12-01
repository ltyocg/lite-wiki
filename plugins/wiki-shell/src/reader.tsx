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
  useState
} from 'react'
import { formatError, type Translate } from './content.ts'
import { DocumentHrefContext, pageHref } from './navigation.ts'
import type { LoadPage } from './preview.ts'
import shellStyles from './shell.module.css'

type Result = { page: LiteWikiEntity; wiki: WikiContent } & ({ error: unknown } | { content: ReactNode })
const ImageSourceContext = createContext<(src: string) => string>((src) => src)
const mdxComponents = { a: ArticleLink, img: ArticleImage }

export function Reader({
  page,
  wiki,
  load,
  section,
  t
}: {
  page: LiteWikiEntity
  wiki: WikiContent
  load: LoadPage
  section: string | null
  t: Translate
}) {
  const { resourceStore } = useApplicationHost()
  const [result, setResult] = useState<Result>()
  const current = result?.wiki === wiki && result.page === page ? result : undefined
  useEffect(() => {
    if (page.kind === 'style' || page.contentType === 'text/plain' || !page.source.trim()) return
    const controller = new AbortController()
    let dispose: (() => void) | undefined
    void load(page, wiki, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) value.dispose()
        else {
          dispose = value.dispose
          setResult({ page, wiki, content: value.content })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setResult({ page, wiki, error })
      }
    )
    return () => {
      controller.abort()
      dispose?.()
    }
  }, [load, page, wiki])

  useEffect(() => {
    if (section && current) document.getElementById(section)?.scrollIntoView()
  }, [section, current])

  if (page.kind === 'style')
    return (
      <pre>
        <code>{page.source}</code>
      </pre>
    )
  if (page.contentType === 'text/plain' && page.source) return <pre>{page.source}</pre>
  if (!page.source.trim()) return <p className={shellStyles.muted}>{t('emptyPage')}</p>
  if (!current)
    return (
      <p className={shellStyles.muted} role="status">
        {t('loading')}
      </p>
    )
  if ('error' in current) return <PreviewError error={current.error} t={t} />

  return (
    <RenderBoundary key={page.updatedAt} t={t}>
      <DocumentHrefContext
        value={(path) => {
          if (path.startsWith('#')) return pageHref(page.id, decode(path.slice(1)))
          const target = decode(path)
          const reference = parseDocumentReference(target)
          if (!reference || target.startsWith('//') || target.startsWith('/')) return path
          const resolved = resolveDocumentReferencePath(target, wiki.documents)
          const document = wiki.documents.find((entry) => entry.canonicalPath === resolved)
          return pageHref(document?.id ?? reference.path, reference.fragment)
        }}
      >
        <ImageSourceContext
          value={(src) => {
            if (!src) return src
            const record = resourceStore.getResource(decode(src))
            return record?.content.mimeType.startsWith('image/')
              ? 'data:' + record.content.mimeType + ';base64,' + record.content.data
              : src
          }}
        >
          <MdxComponentsContext value={mdxComponents}>{current.content}</MdxComponentsContext>
        </ImageSourceContext>
      </DocumentHrefContext>
    </RenderBoundary>
  )
}

function ArticleLink({ href, target, ...props }: ComponentPropsWithoutRef<'a'>) {
  const resolveHref = use(DocumentHrefContext)
  const external = href && /^(?:https?:)?\/\//i.test(href)
  return <a {...props} href={href ? resolveHref(href) : href} target={target ?? (external ? '_blank' : undefined)} />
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

function PreviewError({ error, t }: { error: unknown; t: Translate }) {
  return (
    <div role="alert" className={shellStyles.error}>
      <strong>{t('renderError')}</strong>
      <p className={shellStyles.errorDetail}>{formatError(error, t)}</p>
    </div>
  )
}

class RenderBoundary extends Component<{ children: ReactNode; t: Translate }, { error?: { value: unknown } }> {
  state: { error?: { value: unknown } } = {}

  static getDerivedStateFromError(error: unknown) {
    return { error: { value: error } }
  }

  render() {
    return this.state.error ? <PreviewError error={this.state.error.value} t={this.props.t} /> : this.props.children
  }
}
