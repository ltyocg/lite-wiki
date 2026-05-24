import escapeHtml from 'escape-html'
import {useId} from 'react'
import {useTranslation} from 'react-i18next'
import {MdxRenderer} from '../../../core/mdx-renderer.tsx'
import {buildTailwindRuntimeHeadMarkup} from '../../../core/tailwind-runtime.ts'
import {SYSTEM_COLOR_SCHEME} from '../../../core/ui/hooks/useColorScheme.ts'
import {emptyMutedTextClassName, htmlDocumentBodyClassName, htmlDocumentFrameClassName, plainDocumentClassName, richTextContentClassName} from '../../../core/ui/tailwind-classes.ts'
import {getLoadingLabel} from '../lib/wiki-content.ts'
import type {LiteWikiDocument} from '../types.ts'

type DocumentRendererProps = {
  document: Pick<LiteWikiDocument, 'contentType' | 'text' | 'title'>
  documents: Pick<LiteWikiDocument, 'contentType' | 'text' | 'title'>[]
  knownTitles: Set<string>
  loadingLabel?: string
  openDocument: (title: string) => void
}

export function DocumentRenderer({document, documents, knownTitles, loadingLabel, openDocument}: DocumentRendererProps) {
  const {t} = useTranslation()
  if (document.text.trim() === '') {
    return (
      <div className={richTextContentClassName}>
        <p className={emptyMutedTextClassName}>{t('emptyEntry')}</p>
      </div>
    )
  }

  if (document.contentType === 'text/plain') {
    return (
      <div className={richTextContentClassName}>
        <pre className={plainDocumentClassName}>{document.text}</pre>
      </div>
    )
  }

  if (document.contentType === 'text/html') {
    return <HtmlDocumentRenderer html={document.text} title={document.title}/>
  }

  return (
    <div className={richTextContentClassName}>
      <MdxRenderer
        format={document.contentType === 'text/markdown'
          ? 'md'
          : document.contentType === 'text/jsx'
            ? 'jsx'
            : 'mdx'}
        documents={documents}
        source={document.text}
        knownTitles={knownTitles}
        loadingLabel={loadingLabel ?? getLoadingLabel(t, document.contentType)}
        openDocument={openDocument}
        title={document.title}
      />
    </div>
  )
}

function HtmlDocumentRenderer({html, title}: {
  html: string
  title: string
}) {
  const titleId = useId()

  return (
    <iframe
      title={title || titleId}
      className={htmlDocumentFrameClassName}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={buildHtmlPreviewDocument(html, title)}
    />
  )
}

function buildHtmlPreviewDocument(html: string, title: string) {
  const escapedTitle = escapeHtml(title)
  const tailwindRuntimeHeadMarkup = buildTailwindRuntimeHeadMarkup()
  const theme = document.documentElement.dataset.theme ?? SYSTEM_COLOR_SCHEME

  return `<!doctype html>
<html lang="en" data-theme="${theme}">
  <head>
    <meta charset="utf-8">
    <title>${escapedTitle}</title>
    <base target="_blank">
    ${tailwindRuntimeHeadMarkup}
  </head>
  <body class="${htmlDocumentBodyClassName}">${html}</body>
</html>`
}
