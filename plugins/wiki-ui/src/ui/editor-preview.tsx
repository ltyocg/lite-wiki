import {
  collectModuleRequests,
  createComponentResourceId,
  createUniqueDocumentPath,
  createWikiEntityId,
  type LiteWikiEntity,
  resolveWikiResourceImport,
  type WikiContent
} from '@lite-wiki/wiki-domain/helpers'
import { useEffect, useMemo, useState } from 'react'
import { entityKind, formatError, type PageDraft, planPageEdit, type Translate } from './content.ts'
import styles from './editor-preview.module.css'
import type { LoadPage } from './preview.ts'
import readerStyles from './reader.module.css'
import { Reader } from './reader.tsx'
import uiStyles from './wiki-ui.module.css'

export function EditorPreview({
                                draft,
                                original,
                                wiki,
                                load,
                                t
                              }: {
  draft: PageDraft
  original: LiteWikiEntity | null
  wiki: WikiContent
  load: LoadPage
  t: Translate
}) {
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
      const plan = planPageEdit(wiki, original, { ...snapshot, title }, identity, t)
      const page = plan.page.kind === 'style' ? findStyleConsumer(plan.wiki, plan.page.path) : plan.page
      return { wiki: plan.wiki, page }
    } catch (error) {
      return { error: formatError(error, t) }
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
          <p role="alert" className={uiStyles.error}>
            {view.error}
          </p>
        ) : view.page ? (
          <div className={readerStyles.prose}>
            <Reader
              key={view.page.id}
              page={view.page}
              wiki={view.wiki}
              load={load}
              section={null}
              retainPreview
              t={t}
            />
          </div>
        ) : (
          <p className={uiStyles.muted}>{t('noStylePreview')}</p>
        ))}
    </section>
  )
}

function previewName(draft: PageDraft, wiki: WikiContent, id: string, t: Translate): string {
  const type = draft.contentType
  if (entityKind(type) === 'document')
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
