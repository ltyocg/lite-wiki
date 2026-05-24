import escapeHtml from 'escape-html'
import {startTransition, useEffect, useId, useState} from 'react'
import {useTranslation} from 'react-i18next'
import {MdxRenderer} from '../../../core/mdx-renderer.tsx'
import {buildTailwindPreviewCss, getTailwindCompiledCss} from '../../../core/tailwind-runtime.ts'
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
  const resolvedTitle = title || titleId
  const [srcDoc, setSrcDoc] = useState(() => buildHtmlPreviewDocument(html, resolvedTitle, getTailwindCompiledCss()))

  useEffect(() => {
    const baselineDocument = buildHtmlPreviewDocument(html, resolvedTitle, getTailwindCompiledCss())
    setSrcDoc((currentDocument) => currentDocument === baselineDocument ? currentDocument : baselineDocument)

    let cancelled = false

    void buildTailwindPreviewCss(html)
      .then((tailwindCss) => {
        if (cancelled) {
          return
        }

        const nextDocument = buildHtmlPreviewDocument(html, resolvedTitle, tailwindCss)
        startTransition(() => {
          setSrcDoc((currentDocument) => currentDocument === nextDocument ? currentDocument : nextDocument)
        })
      })
      .catch((error) => {
        console.error('Failed to build Tailwind preview CSS.', error)
      })

    return () => {
      cancelled = true
    }
  }, [html, resolvedTitle])

  return (
    <iframe
      title={resolvedTitle}
      className={htmlDocumentFrameClassName}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
    />
  )
}

function buildHtmlPreviewDocument(html: string, title: string, tailwindCss: string | null) {
  const escapedTitle = escapeHtml(title)
  const theme = document.documentElement.dataset.theme ?? SYSTEM_COLOR_SCHEME
  const tailwindStyleMarkup = tailwindCss && tailwindCss.trim() !== ''
    ? `<style data-lite-wiki-tailwind="preview">${escapeStyleText(tailwindCss)}</style>`
    : ''

  return `<!doctype html>
<html lang="en" data-theme="${theme}">
  <head>
    <meta charset="utf-8">
    <title>${escapedTitle}</title>
    <base target="_blank">
    ${tailwindStyleMarkup}
  </head>
  <body class="${htmlDocumentBodyClassName}">${html}</body>
</html>`
}

function escapeStyleText(source: string) {
  return source.replace(/<\/style/gi, '<\\/style')
}
