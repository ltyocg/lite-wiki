import { getContentTypeLabel, type LiteWikiEntity, type WikiContent } from '@lite-wiki/wiki-domain/helpers'
import type { PageDraft } from '@lite-wiki/wiki-domain/page-edit'
import { useLayoutEffect, useRef, useState } from 'react'
import { contentTypes, entityKind, formatError, readPageDraft, type Translate } from './content.ts'
import { EditorPreview } from './editor-preview.tsx'
import styles from './editor.module.css'
import { Icon } from './icon.tsx'
import type { LoadPage } from './page-loader.ts'
import { RenderBoundary } from './reader.tsx'
import uiStyles from './wiki-ui.module.css'

export function Editor({
  page,
  draft,
  wiki,
  load,
  onDraftChange,
  save,
  remove,
  t
}: {
  page: LiteWikiEntity | null
  draft: PageDraft
  wiki: WikiContent
  load: LoadPage
  onDraftChange(draft: PageDraft): void
  save(draft: PageDraft): void
  remove(): void
  t: Translate
}) {
  const form = useRef<HTMLFormElement>(null)
  const sourceEditor = useRef<HTMLTextAreaElement>(null)
  const [localDraft, setLocalDraft] = useState(draft)
  const [error, setError] = useState('')
  const [showPreview, setShowPreview] = useState(true)
  const type = localDraft.contentType
  const kind = entityKind(type)
  const availableTypes = contentTypes.filter((item) => {
    const itemKind = entityKind(item)
    return page ? itemKind === page.kind : (itemKind === 'document') === (kind === 'document')
  })

  useLayoutEffect(() => {
    setLocalDraft(draft)
  }, [draft])

  useLayoutEffect(() => {
    if (page) sourceEditor.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.id])

  const updateDraft = () => {
    if (!form.current) return
    const nextDraft = readPageDraft(new FormData(form.current), localDraft)
    setLocalDraft(nextDraft)
    onDraftChange(nextDraft)
  }

  return (
    <section id="wiki-editor" className={styles.editor} aria-label={t(page ? 'edit' : 'newPage')}>
      <form
        id="wiki-edit-form"
        className={styles.fields}
        ref={form}
        onSubmit={(event) => {
          event.preventDefault()
          try {
            save(readPageDraft(new FormData(event.currentTarget), localDraft))
          } catch (failure) {
            setError(formatError(failure, t))
          }
        }}
        onChange={updateDraft}
      >
        <label className={styles.label}>
          {t(kind === 'document' ? 'title' : 'filePath')}
          <input
            className={uiStyles.field}
            required
            autoFocus={!page}
            name="title"
            defaultValue={draft.title}
            placeholder={
              kind === 'style'
                ? 'Panel.module.css'
                : kind === 'component'
                  ? type === 'text/jsx'
                    ? 'Panel.jsx'
                    : 'Panel.tsx'
                  : undefined
            }
          />
        </label>
        <label className={styles.label}>
          {t('format')}
          <select className={uiStyles.field} name="format" defaultValue={draft.contentType}>
            {availableTypes.map((item) => (
              <option key={item} value={item}>
                {getContentTypeLabel(t, item)}
              </option>
            ))}
          </select>
        </label>
        {type !== 'text/plain' && (
          <label className={styles.previewToggle}>
            <input
              type="checkbox"
              checked={showPreview}
              onChange={(event) => {
                event.stopPropagation()
                setShowPreview(event.currentTarget.checked)
              }}
            />
            {t('livePreview')}
          </label>
        )}
      </form>

      <div className={styles.panes}>
        <div className={styles.source} onChange={updateDraft}>
          <label className={styles.paneHeading} htmlFor="wiki-source">
            {t('source')}
          </label>
          <textarea
            className={`${styles.codeField} ${styles.mainSource}`}
            id="wiki-source"
            name="source"
            form="wiki-edit-form"
            defaultValue={draft.source}
            ref={sourceEditor}
            spellCheck={kind === 'document'}
          />
          {kind === 'component' && (
            <details className={styles.previewConfig}>
              <summary>{t('previewConfig')}</summary>
              <textarea
                className={`${uiStyles.field} ${styles.codeField} ${styles.previewSource}`}
                name="preview"
                form="wiki-edit-form"
                aria-label={t('previewConfig')}
                spellCheck={false}
                defaultValue={draft.previewSource}
                placeholder="export default { props: {} }"
              />
            </details>
          )}
        </div>
        {showPreview && type !== 'text/plain' && (
          <div className={styles.preview}>
            <div className={styles.paneHeading}>{t('preview')}</div>
            <RenderBoundary t={t}>
              <EditorPreview draft={localDraft} original={page} wiki={wiki} t={t} load={load} />
            </RenderBoundary>
          </div>
        )}
      </div>

      {(page || error) && (
        <footer className={styles.footer}>
          {error && (
            <p role="alert" className={`${uiStyles.error} ${styles.error}`}>
              {error}
            </p>
          )}
          {page && (
            <button
              type="button"
              className={`${uiStyles.quiet} ${styles.deleteButton}`}
              onClick={() => {
                if (!page || !window.confirm(t('confirmDelete', { title: page.title }))) return
                try {
                  remove()
                } catch (failure) {
                  setError(formatError(failure, t))
                }
              }}
            >
              <Icon name="trash" />
              {t('delete')}
            </button>
          )}
        </footer>
      )}
    </section>
  )
}
