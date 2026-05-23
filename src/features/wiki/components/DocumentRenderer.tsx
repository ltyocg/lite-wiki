import escapeHtml from 'escape-html'
import {useId} from 'react'
import {useTranslation} from 'react-i18next'
import {MdxRenderer} from '../../../core/mdx-renderer.tsx'
import {adoptStyleSheet} from '../../../core/style-registry.ts'
import {getLoadingLabel} from '../lib/wiki-content.ts'
import type {LiteWikiDocument} from '../types.ts'
import documentRendererStyles from './DocumentRenderer.css' with {type: 'css'}

adoptStyleSheet(documentRendererStyles, 'components')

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
    return <p className="empty-copy">{t('emptyEntry')}</p>
  }

  if (document.contentType === 'text/plain') {
    return <pre className="plain-document-view">{document.text}</pre>
  }

  if (document.contentType === 'text/html') {
    return <HtmlDocumentRenderer html={document.text} title={document.title}/>
  }

  return (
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
      className="html-document-frame"
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={buildHtmlPreviewDocument(html, title)}
    />
  )
}

function buildHtmlPreviewDocument(html: string, title: string) {
  const escapedTitle = escapeHtml(title)

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${escapedTitle}</title>
    <base target="_blank">
    <style>
      :root {
        color-scheme: light dark;
      }

      * {
        box-sizing: border-box;
      }

      html,
      body {
        margin: 0;
        padding: 0;
      }

      body {
        padding: 16px 18px;
        font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        line-height: 1.6;
        overflow-wrap: anywhere;
      }

      img,
      svg,
      video,
      canvas,
      iframe,
      table {
        max-width: 100%;
      }

      pre {
        white-space: pre-wrap;
      }
    </style>
  </head>
  <body>${html}</body>
</html>`
}
