import type { Translate } from '@lite-wiki/core'
import {
  collectModuleRequests,
  createComponentResourceId,
  createUniqueDocumentPath,
  createWikiEntityId,
  isDocumentContentType,
  type LiteWikiEntity,
  resolveWikiResourceImport,
  type WikiContent
} from '@lite-wiki/wiki-domain/helpers'
import { type PageDraft, planPageEdit } from '@lite-wiki/wiki-domain/page-edit'
import { useEffect, useMemo, useState } from 'react'
import styles from './editor-preview.module.css'
import type { LoadPage } from './page-loader.ts'
import readerStyles from './reader.module.css'
import { ContentError, Reader } from './reader.tsx'

interface EditorPreviewProps {
  draft: PageDraft
  original: LiteWikiEntity | null
  wiki: WikiContent
  t: Translate
  load: LoadPage
}

/** 只投影未应用的草稿；显示使用宿主的正文渲染器，不创建第二套编译器或写入 Store。 */
export function EditorPreview({ draft, original, wiki, load, t }: EditorPreviewProps) {
  const [snapshot, setSnapshot] = useState(draft)
  const [identity] = useState(() => ({
    documentId: original?.id ?? createWikiEntityId(),
    updatedAt: original?.updatedAt ?? new Date().toISOString()
  }))

  useEffect(() => {
    const timer = window.setTimeout(() => setSnapshot(draft), 200)
    return () => window.clearTimeout(timer)
  }, [draft])

  const view = useMemo(() => {
    if (!snapshot.source.trim()) return null
    try {
      const title = snapshot.title || original?.title || previewName(snapshot, wiki, identity.documentId, t)
      const plan = planPageEdit(wiki, original, { ...snapshot, title }, identity)
      const page = plan.page.kind === 'style' ? findStyleConsumer(plan.wiki, plan.page.path) : plan.page
      return { wiki: plan.wiki, page }
    } catch (error) {
      return { error }
    }
  }, [identity, original, snapshot, t, wiki])

  return (
    <section
      className={styles.preview}
      aria-label={t('preview')}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest('a[href^="#page="]')) event.preventDefault()
      }}
    >
      {view &&
        ('error' in view ? (
          <ContentError error={view.error} t={t} />
        ) : view.page ? (
          <div className={readerStyles.prose}>
            <Reader page={view.page} wiki={view.wiki} load={load} section={null} retainPreview t={t} />
          </div>
        ) : (
          <p>{t('noStylePreview')}</p>
        ))}
    </section>
  )
}

function previewName(draft: PageDraft, wiki: WikiContent, id: string, t: Translate): string {
  const type = draft.contentType
  if (isDocumentContentType(type))
    return createUniqueDocumentPath(
      wiki.documents.filter(({ parentId }) => parentId === draft.parentId).map(({ slug }) => slug),
      t('untitled')
    )
  return id + (type === 'text/css' ? '.module.css' : type === 'text/jsx' ? '.jsx' : '.tsx')
}

function findStyleConsumer(wiki: WikiContent, path: string) {
  const mdxDocuments = wiki.documents.filter(({ contentType }) => contentType === 'text/mdx')
  const target = createComponentResourceId(path)
  return [...wiki.userComponents, ...mdxDocuments].find((entry) => {
    const sources = entry.kind === 'component' ? [entry.source, entry.previewSource] : [entry.source]
    return sources.some((source) =>
      collectModuleRequests(source).some(({ specifier, attributes }) => {
        if (attributes.type !== undefined || attributes.resolver !== undefined) return false
        return resolveWikiResourceImport(specifier, entry.id) === target
      })
    )
  })
}
