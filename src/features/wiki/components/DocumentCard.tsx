import {useTranslation} from 'react-i18next'
import {adoptStyleSheet} from '../../../core/style-registry.ts'
import {getContentTypeLabel, getDocumentIcon} from '../lib/wiki-content.ts'
import {formatDate, normalizeAppLanguage} from '../lib/wiki-format.ts'
import type {LiteWikiDocument} from '../types.ts'
import {DocumentRenderer} from './DocumentRenderer.tsx'
import entryCardStyles from './EntryCard.css' with {type: 'css'}

adoptStyleSheet(entryCardStyles, 'components')

type DocumentCardProps = {
  active: boolean
  document: LiteWikiDocument
  isFullscreen: boolean
  knownTitles: Set<string>
  onClose: () => void
  onDelete: () => void
  onEdit: () => void
  onSelect?: () => void
  onToggleFullscreen: () => void
  openDocument: (title: string) => void
}

export function DocumentCard({
  active,
  document,
  isFullscreen,
  knownTitles,
  onClose,
  onDelete,
  onEdit,
  onSelect,
  onToggleFullscreen,
  openDocument,
}: DocumentCardProps) {
  const {t, i18n} = useTranslation()
  const language = normalizeAppLanguage(i18n.resolvedLanguage ?? i18n.language)

  return (
    <article
      className="entry-card"
      data-active={active ? 'true' : 'false'}
      data-fullscreen={isFullscreen ? 'true' : 'false'}
      onClick={onSelect}
    >
      <header className="entry-header">
        <div className="entry-title-row">
          <span className="entry-avatar">{getDocumentIcon(document)}</span>
          <div className="entry-heading">
            <p className="entry-overline">{document.system ? t('systemDocument') : t('regularDocument')}</p>
            <h3>{document.title}</h3>
            <div className="entry-meta">
              <span>{getContentTypeLabel(t, document.contentType)}</span>
              <span>{t('createdAt', {value: formatDate(document.createdAt, language)})}</span>
              <span>{t('updatedAt', {value: formatDate(document.updatedAt, language)})}</span>
            </div>
          </div>
        </div>
        <div className="entry-tools">
          <button
            type="button"
            className="toolbar-button"
            onClick={(event) => {
              event.stopPropagation()
              onEdit()
            }}
          >
            {t('edit')}
          </button>
          <button
            type="button"
            className="toolbar-button"
            onClick={(event) => {
              event.stopPropagation()
              onToggleFullscreen()
            }}
          >
            {isFullscreen ? t('exitFullscreen') : t('fullscreen')}
          </button>
          <button
            type="button"
            className="toolbar-button"
            onClick={(event) => {
              event.stopPropagation()
              onClose()
            }}
          >
            {t('close')}
          </button>
          <button
            type="button"
            className="toolbar-button toolbar-button-danger"
            onClick={(event) => {
              event.stopPropagation()
              onDelete()
            }}
          >
            {t('delete')}
          </button>
        </div>
      </header>

      <div className="entry-body">
        <DocumentRenderer document={document} knownTitles={knownTitles} openDocument={openDocument}/>
      </div>
    </article>
  )
}
