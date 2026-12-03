import { type ReactNode, useState } from 'react'
import styles from './catalog-pane.module.css'

const minWidth = 12
const maxWidth = 24
const defaultWidth = 15.5

type Drag = {
  pointerId: number
  startX: number
  startWidth: number
  remPerPixel: number
}

export function CatalogPane({ catalogId, label, children }: { catalogId: string; label: string; children: ReactNode }) {
  const [width, setWidth] = useState(defaultWidth)
  const [drag, setDrag] = useState<Drag>()

  return (
    <div className={styles.pane} style={{ inlineSize: width + 'rem' }}>
      {children}
      <div
        className={styles.divider}
        role="separator"
        tabIndex={0}
        aria-label={label}
        aria-controls={catalogId}
        aria-orientation="vertical"
        aria-valuemin={minWidth}
        aria-valuemax={maxWidth}
        aria-valuenow={Number(width.toFixed(2))}
        data-dragging={Boolean(drag) || undefined}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return
          switch (event.key) {
            case 'ArrowLeft':
            case 'ArrowRight': {
              const step = (event.key === 'ArrowLeft' ? -1 : 1) * inlineDirection(event.currentTarget)
              setWidth((current) => clampWidth(current + step))
              break
            }
            case 'Home':
              setWidth(minWidth)
              break
            case 'End':
              setWidth(maxWidth)
              break
            default:
              return
          }
          event.preventDefault()
        }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || drag) return
          const control = event.currentTarget
          event.preventDefault()
          control.setPointerCapture(event.pointerId)
          control.focus({ preventScroll: true })
          const pixelsPerRem = parseFloat(getComputedStyle(control.ownerDocument.documentElement).fontSize)
          setDrag({
            pointerId: event.pointerId,
            startX: event.clientX,
            startWidth: width,
            remPerPixel: inlineDirection(control) / pixelsPerRem
          })
        }}
        onPointerMove={({ pointerId, clientX }) => {
          if (drag?.pointerId === pointerId) {
            setWidth(clampWidth(drag.startWidth + (clientX - drag.startX) * drag.remPerPixel))
          }
        }}
        onLostPointerCapture={({ pointerId }) => {
          if (drag?.pointerId === pointerId) setDrag(undefined)
        }}
      />
    </div>
  )
}

function clampWidth(width: number) {
  return Math.max(minWidth, Math.min(maxWidth, width))
}

function inlineDirection(element: HTMLElement) {
  return getComputedStyle(element).direction === 'rtl' ? -1 : 1
}
