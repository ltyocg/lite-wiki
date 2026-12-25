import type { LiteWikiEntity } from '@lite-wiki/wiki-domain/helpers'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { entityPath, type Translate } from './content.ts'
import { Icon } from './icon.tsx'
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
  const queryInput = useRef<HTMLInputElement>(null)
  const selectedResult = useRef<HTMLAnchorElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const needle = query.trim().toLocaleLowerCase()
  const matches = useMemo(
    () =>
      !open
        ? []
        : needle
          ? items.filter((item) => (item.title + '\n' + entityPath(item)).toLocaleLowerCase().includes(needle))
          : items,
    [items, needle, open]
  )
  const selectedIndex = matches.length ? Math.min(activeIndex, matches.length - 1) : 0

  useEffect(() => {
    selectedResult.current?.scrollIntoView({ block: 'nearest' })
  }, [matches, selectedIndex])

  useEffect(() => {
    const controller = new AbortController()
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.shiftKey || event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey)
          return
        if (document.querySelector('dialog[open]')) return
        event.preventDefault()
        setOpen(true)
        dialog.current?.showModal()
        queryInput.current?.focus()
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
      aria-label={t('find')}
      onToggle={(event) => {
        const isOpen = event.currentTarget.open
        setOpen(isOpen)
        if (isOpen) queryInput.current?.focus()
      }}
      onClose={() => {
        setOpen(false)
        setQuery('')
        setActiveIndex(0)
      }}
    >
      <form
        className={styles.form}
        role="search"
        onSubmit={(event) => {
          event.preventDefault()
          const target = matches[selectedIndex] ?? matches[0]
          if (target) {
            dialog.current?.close()
            window.location.hash = pageHref(target.id)
          }
        }}
      >
        <Icon name="search" size={20} />
        <input
          ref={queryInput}
          type="search"
          id="wiki-query"
          className={styles.query}
          aria-label={t('find')}
          placeholder={t('searchPlaceholder')}
          autoFocus
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value)
            setActiveIndex(0)
          }}
          onKeyDown={(event) => {
            if (!matches.length) return
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setActiveIndex((currentIndex) => Math.min(matches.length - 1, currentIndex + 1))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setActiveIndex((currentIndex) => Math.max(0, currentIndex - 1))
            }
          }}
        />
        <button
          type="button"
          className={uiStyles.quiet}
          {...{ commandfor: 'wiki-search', command: 'close' }}
          aria-label={t('cancel')}
        >
          <Icon name="close" size={18} />
        </button>
      </form>
      {open &&
        (matches.length ? (
          <ul className={styles.results}>
            {matches.map((item, index) => (
              <li key={item.id}>
                <a
                  ref={index === selectedIndex ? selectedResult : undefined}
                  className={styles.result}
                  href={pageHref(item.id)}
                  aria-current={item.id === current ? 'page' : undefined}
                  data-selected={index === selectedIndex || undefined}
                  onClick={() => dialog.current?.close()}
                >
                  <Icon name={item.kind} size={17} />
                  <span>
                    {item.title}
                    {entityPath(item) !== item.title && <small className={styles.resultPath}>{entityPath(item)}</small>}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty} role="status">
            {t('noResults')}
          </p>
        ))}
      <div className={styles.footer}>{languageControl}</div>
    </dialog>
  )
}
