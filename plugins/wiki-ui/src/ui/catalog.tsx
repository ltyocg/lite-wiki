import logo from '@lite-wiki/core/logo.svg' with { type: 'text' }
import type {
  DocumentDropTarget,
  FileDropTarget,
  LiteWikiDirectory,
  LiteWikiDocument,
  LiteWikiEntity,
  LiteWikiFile
} from '@lite-wiki/wiki-domain/helpers'
import type { ReactNode } from 'react'
import styles from './catalog.module.css'
import type { Translate } from './content.ts'
import { type DocumentDraft, DocumentTree } from './document-tree.tsx'
import { FileTree } from './file-tree.tsx'
import { Icon } from './icon.tsx'
import { searchCommand } from './search.tsx'

const logoUrl = `data:image/svg+xml,${encodeURIComponent(logo)}`

export function ancestorsOf(page: LiteWikiEntity | undefined, documents: LiteWikiDocument[]): LiteWikiDocument[] {
  const ancestors: LiteWikiDocument[] = []
  if (page?.kind !== 'document') return ancestors
  const documentsById = new Map(documents.map((document) => [document.id, document]))
  let parentId = page.parentId
  while (parentId) {
    const parent = documentsById.get(parentId)
    if (!parent) break
    ancestors.unshift(parent)
    parentId = parent.parentId
  }
  return ancestors
}

export function Catalog({
  id,
  documents,
  files,
  directories,
  page,
  ancestors,
  dirtyIds,
  draft,
  locale,
  onDocumentMove,
  onFileMove,
  onCreate,
  onCreateFile,
  onCreateDirectory,
  homeHref,
  languageControl,
  t
}: {
  id: string
  documents: LiteWikiDocument[]
  files: LiteWikiFile[]
  directories: LiteWikiDirectory[]
  page: LiteWikiEntity | undefined
  ancestors: LiteWikiDocument[]
  dirtyIds?: ReadonlySet<string>
  draft?: DocumentDraft
  locale: string
  onDocumentMove(sourceId: string, drop: DocumentDropTarget): LiteWikiDocument | undefined
  onFileMove(sourcePath: string, drop: FileDropTarget): string | undefined
  onCreate?: (parentId: string | null) => void
  onCreateFile?: (parent: string) => void
  onCreateDirectory(parent: string, name: string): string
  homeHref: string
  languageControl: ReactNode
  t: Translate
}) {
  return (
    <aside id={id} className={styles.catalog} aria-label={t('catalog')}>
      <header className={styles.header}>
        <Brand href={homeHref} />
        <button
          type="button"
          className={styles.searchButton}
          {...searchCommand}
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+K Meta+K"
        >
          <Icon name="search" size={17} />
          {t('find')}
          <kbd className={styles.searchShortcut}>{navigator.platform.startsWith('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
        </button>
      </header>
      <nav className={styles.sections} aria-label={t('catalog')}>
        <section>
          <DocumentTree
            documents={documents}
            current={page?.kind === 'document' ? page.id : undefined}
            ancestors={ancestors}
            dirtyIds={dirtyIds}
            draft={draft}
            onMove={onDocumentMove}
            onCreate={onCreate}
            t={t}
          />
        </section>
        <section>
          <FileTree
            files={files}
            directories={directories}
            current={page?.kind !== 'document' ? page?.path : undefined}
            dirtyIds={dirtyIds}
            locale={locale}
            onMove={onFileMove}
            onCreateFile={onCreateFile}
            onCreateDirectory={onCreateDirectory}
            t={t}
          />
        </section>
      </nav>
      <footer className={styles.footer}>{languageControl}</footer>
    </aside>
  )
}

export function Brand({ href, mobile = false }: { href: string; mobile?: boolean }) {
  return (
    <a className={mobile ? `${styles.brand} ${styles.mobileBrand}` : styles.brand} href={href}>
      <img className={styles.logo} src={logoUrl} alt="" />
      LiteWiki
    </a>
  )
}
