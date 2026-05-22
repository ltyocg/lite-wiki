import {CodeEditor} from '$:/core/code-editor.tsx'
import {adoptStyleSheets} from '$:/core/style-registry.ts'
import type {ResolvedTheme} from '$:/core/theme.ts'
import {useDeferredValue} from 'react'
import {useTranslation} from 'react-i18next'
import {CONTENT_TYPE_OPTIONS, getContentTypeLabel, getEditorPlaceholder, getLoadingLabel} from '../lib/wiki-content.ts'
import type {EditorState, LiteWikiContentType} from '../types.ts'
import {DocumentRenderer} from './DocumentRenderer.tsx'
import editorCardStyles from './EditorCard.css' with {type: 'css'}
import entryCardStyles from './EntryCard.css' with {type: 'css'}

adoptStyleSheets([entryCardStyles, editorCardStyles], 'components')

type EditorCardProps = {
  draft: EditorState
  isFullscreen: boolean
  knownTitles: Set<string>
  onCancel: () => void
  onChange: (state: EditorState | null) => void
  onDelete?: () => void
  openDocument: (title: string) => void
  onToggleFullscreen: () => void
  onSave: () => void
  resolvedTheme: ResolvedTheme
}

export function EditorCard({
                             draft,
                             isFullscreen,
                             knownTitles,
                             onCancel,
                             onChange,
                             onDelete,
                             openDocument,
                             onToggleFullscreen,
                             onSave,
                             resolvedTheme
                           }: EditorCardProps) {
  const {t} = useTranslation()
  const deferredTitle = useDeferredValue(draft.title.trim())
  const deferredText = useDeferredValue(draft.text)

  return (
    <article className="entry-card entry-card-editor" data-active="true" data-fullscreen={isFullscreen ? 'true' : 'false'}>
      <header className="entry-header">
        <div className="entry-title-row">
          <span className="entry-avatar">{draft.mode === 'new' ? 'N' : 'E'}</span>
          <div className="entry-heading">
            <p className="entry-overline">{draft.mode === 'new' ? t('editorNewEntry') : t('editorEditEntry')}</p>
            <input
              className="entry-title-input"
              value={draft.title}
              onChange={(event) => onChange({...draft, title: event.target.value})}
              aria-label={t('titleLabel')}
              placeholder={t('titlePlaceholder')}
            />
            <div className="entry-meta">
              <span>{draft.mode === 'new' ? t('editorDraftSavedLocally') : t('editorOverwriteCurrentEntry')}</span>
              <span>{getContentTypeLabel(t, draft.contentType)}</span>
            </div>
          </div>
        </div>
        <div className="entry-tools">
          <button type="button" className="toolbar-button" onClick={onToggleFullscreen}>
            {isFullscreen ? t('exitFullscreen') : t('fullscreen')}
          </button>
        </div>
      </header>

      <div className="editor-grid">
        <div className="editor-fields-row">
          <label className="editor-field">
            <span>{t('contentTypeLabel')}</span>
            <select
              value={draft.contentType}
              onChange={(event) => onChange({...draft, contentType: event.target.value as LiteWikiContentType})}
            >
              {CONTENT_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {getContentTypeLabel(t, option.value)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="editor-workbench">
          <div className="editor-field editor-pane">
            <CodeEditor
              ariaLabel={t('entryEditorAriaLabel')}
              contentType={draft.contentType}
              minHeight={isFullscreen ? '100%' : undefined}
              onChange={(value) => onChange({...draft, text: value})}
              placeholder={getEditorPlaceholder(t, draft.contentType)}
              resolvedTheme={resolvedTheme}
              value={draft.text}
            />
          </div>

          <section className="editor-preview-pane">
            <div className="editor-preview-header">
              <span>{t('livePreview')}</span>
              <strong>{deferredTitle || t('untitledEntry')} · {getContentTypeLabel(t, draft.contentType)}</strong>
            </div>
            <div className="entry-body editor-preview-body">
              <DocumentRenderer
                document={{
                  contentType: draft.contentType,
                  title: deferredTitle || t('untitledEntry'),
                  text: deferredText
                }}
                knownTitles={knownTitles}
                loadingLabel={getLoadingLabel(t, draft.contentType)}
                openDocument={openDocument}
              />
            </div>
          </section>
        </div>
      </div>

      <footer className="editor-actions">
        {onDelete ? (
          <button type="button" className="toolbar-button toolbar-button-danger" onClick={onDelete}>
            {t('delete')}
          </button>
        ) : <span className="editor-actions-spacer"/>}
        <div className="editor-actions-group">
          <button type="button" className="toolbar-button" onClick={onCancel}>
            {t('cancel')}
          </button>
          <button type="button" className="toolbar-button toolbar-button-primary" onClick={onSave}>
            {t('save')}
          </button>
        </div>
      </footer>
    </article>
  )
}
