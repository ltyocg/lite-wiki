import type { ReactNode, Ref } from 'react'
import styles from './catalog-heading.module.css'

export function CatalogHeading({
                                 title,
                                 disclosure,
                                 children,
                                 ref,
                                 dropActive
                               }: {
  title: string
  disclosure: { open: boolean; toggle(): void }
  children: ReactNode
  ref?: Ref<HTMLDivElement>
  dropActive?: boolean
}) {
  return (
    <div className={styles.heading} ref={ref} data-drop-position={dropActive ? 'inside' : undefined}>
      <h2 className={styles.title}>
        <button type="button" className={styles.toggle} aria-expanded={disclosure.open} onClick={disclosure.toggle}>
          {title}
          <span aria-hidden="true">{disclosure.open ? '▾' : '▸'}</span>
        </button>
      </h2>
      {children}
    </div>
  )
}
