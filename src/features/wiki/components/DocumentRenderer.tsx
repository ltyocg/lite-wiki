import {MdxRenderer} from '$:/core/mdx-renderer.tsx'
import {buildTailwindRuntimeHeadMarkup} from '$:/core/tailwind-runtime.ts'
import {SYSTEM_COLOR_SCHEME} from '$:/core/ui/hooks/useColorScheme.ts'
import escapeHtml from 'escape-html'
import {useId} from 'react'
import {useTranslation} from 'react-i18next'
import {getLoadingLabel} from '../lib/wiki-content.ts'
import type {LiteWikiDocument} from '../types.ts'

const emptyMutedTextClassName = 'text-sm text-slate-500 dark:text-slate-400'
const richTextContentClassName = [
  'grid gap-4 text-[15px] leading-7 text-slate-800 dark:text-slate-200',
  '[&>*]:m-0',
  '[&_h1]:mt-2 [&_h1]:text-3xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h1]:leading-[1.25] [&_h1]:text-slate-950 dark:[&_h1]:text-white',
  '[&_h2]:mt-4 [&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:leading-[1.25] [&_h2]:text-slate-950 dark:[&_h2]:text-white',
  '[&_h3]:mt-4 [&_h3]:text-xl [&_h3]:font-semibold [&_h3]:leading-[1.25] [&_h3]:text-slate-950 dark:[&_h3]:text-white',
  '[&_h4]:text-slate-950 dark:[&_h4]:text-white',
  '[&_h5]:text-slate-950 dark:[&_h5]:text-white',
  '[&_h6]:text-slate-950 dark:[&_h6]:text-white',
  '[&_ul]:grid [&_ul]:gap-1.5 [&_ul]:pl-5',
  '[&_ol]:grid [&_ol]:gap-1.5 [&_ol]:pl-5',
  '[&_li::marker]:text-slate-500 dark:[&_li::marker]:text-slate-400',
  '[&_blockquote]:border-l-[3px] [&_blockquote]:border-slate-300 [&_blockquote]:pl-4 [&_blockquote]:text-slate-600 dark:[&_blockquote]:border-slate-700 dark:[&_blockquote]:text-slate-300',
  '[&_pre]:overflow-auto [&_pre]:rounded-2xl [&_pre]:border [&_pre]:border-slate-800/10 [&_pre]:bg-slate-950 [&_pre]:px-4 [&_pre]:py-4 [&_pre]:font-mono [&_pre]:text-[0.9rem] [&_pre]:leading-7 [&_pre]:text-slate-100 dark:[&_pre]:border-slate-700/80',
  '[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-inherit',
  '[&_code]:break-words [&_code]:rounded-md [&_code]:bg-sky-100/70 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.92em] [&_code]:text-sky-900 dark:[&_code]:bg-sky-500/10 dark:[&_code]:text-sky-100',
  '[&_a]:inline-flex [&_a]:items-center [&_a]:gap-1 [&_a]:break-words [&_a]:rounded-md [&_a]:border [&_a]:border-transparent [&_a]:px-1 [&_a]:py-0.5 [&_a]:font-medium [&_a]:text-sky-700 [&_a]:transition',
  '[&_a:hover]:bg-sky-100/70 [&_a:hover]:text-sky-900',
  'dark:[&_a]:text-sky-300 dark:[&_a:hover]:bg-sky-500/10 dark:[&_a:hover]:text-sky-100',
  '[&_hr]:h-px [&_hr]:w-full [&_hr]:border-0 [&_hr]:bg-slate-200 dark:[&_hr]:bg-slate-800',
  '[&_table]:max-w-full [&_table]:w-full [&_table]:border-collapse [&_table]:rounded-2xl [&_table]:border [&_table]:border-slate-200 [&_table]:bg-white/90 dark:[&_table]:border-slate-700 dark:[&_table]:bg-slate-950/60',
  '[&_th]:border-b [&_th]:border-slate-200 [&_th]:bg-slate-50/90 [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:align-top [&_th]:text-[0.83rem] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-[0.04em] [&_th]:text-slate-500 dark:[&_th]:border-slate-800 dark:[&_th]:bg-slate-900 dark:[&_th]:text-slate-300',
  '[&_td]:border-b [&_td]:border-slate-200 [&_td]:px-3 [&_td]:py-2.5 [&_td]:text-left [&_td]:align-top dark:[&_td]:border-slate-800',
  '[&_tr:last-child_td]:border-b-0',
  '[&_img]:max-w-full [&_img]:rounded-2xl [&_img]:border [&_img]:border-slate-200 dark:[&_img]:border-slate-700',
  '[&_svg]:max-w-full [&_video]:max-w-full [&_canvas]:max-w-full [&_iframe]:max-w-full',
  "[&_input[type='checkbox']]:mr-2",
  '[&_ul.contains-task-list]:pl-0 [&_ul.contains-task-list>li]:list-none',
].join(' ')
const plainDocumentClassName = [
  'whitespace-pre-wrap break-words rounded-2xl border border-slate-200 bg-slate-50/80',
  'p-4 font-mono text-sm leading-7 text-slate-800',
  'dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100',
].join(' ')
const htmlDocumentFrameClassName = [
  'min-h-[480px] w-full rounded-2xl border border-slate-200 bg-white',
  'dark:border-slate-700 dark:bg-slate-950',
].join(' ')
const htmlDocumentBodyClassName = [
  richTextContentClassName,
  'min-h-screen bg-white p-4 text-slate-900 dark:bg-slate-950 dark:text-slate-100',
].join(' ')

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
