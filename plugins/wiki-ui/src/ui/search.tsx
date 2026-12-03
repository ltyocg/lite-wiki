import type { LiteWikiEntity } from '@lite-wiki/wiki-domain/helpers'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { entityPath, type Translate } from './content.ts'
import { pageHref } from './navigation.ts'
import styles from './search.module.css'
import uiStyles from './wiki-ui.module.css'

export const searchCommand = { commandfor: 'wiki-search', command: 'show-modal' }

export function Search({
                         items,
                         current,
                         languageControl,
                         t
                       }: {
  items: LiteWikiEntity[]
  current: string | undefined
  languageControl: ReactNode
  t: Translate
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const needle = query.trim().toLocaleLowerCase()
  const matches = needle
    ? items.filter((item) => (item.title + '\n' + entityPath(item)).toLocaleLowerCase().includes(needle))
    : items

  useEffect(() => {
    const controller = new AbortController()
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey) return
        if (document.querySelector('dialog[open]')) return
        event.preventDefault()
        dialog.current?.showModal()
      },
      { signal: controller.signal }
    )
    return () => controller.abort()
  }, [])

  return (
    <dialog
      ref={dialog}
      id="wiki-search"
      className={styles.dialog}
      closedby="any"
      aria-labelledby="wiki-search-title"
      onClose={() => setQuery('')}
    >
      <form
        className={styles.form}
        role="search"
        onSubmit={(event) => {
          event.preventDefault()
          const first = matches[0]
          if (first) {
            dialog.current?.close()
            window.location.hash = pageHref(first.id)
          }
        }}
      >
        <label className={styles.label} htmlFor="wiki-query" id="wiki-search-title">
          {t('find')}
        </label>
        <input
          type="search"
          id="wiki-query"
          className={`${uiStyles.field} ${styles.query}`}
          placeholder={t('searchPlaceholder')}
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <button
          type="button"
          className={uiStyles.quiet}
          {...{ commandfor: 'wiki-search', command: 'close' }}
          aria-label={t('cancel')}
        >
          ×
        </button>
      </form>
      {matches.length ? (
        <ul className={styles.results}>
          {matches.map((item) => (
            <li key={item.id}>
              <a
                className={styles.result}
                href={pageHref(item.id)}
                aria-current={item.id === current ? 'page' : undefined}
                onClick={() => dialog.current?.close()}
              >
                {item.title}
                {entityPath(item) !== item.title && <small className={styles.resultPath}>{entityPath(item)}</small>}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className={uiStyles.muted} role="status">
          {t('noResults')}
        </p>
      )}
      <div className={styles.footer}>{languageControl}</div>
    </dialog>
  )
}
