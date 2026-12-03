import { pointerIntersection } from '@dnd-kit/collision'
import { type DragDropProvider, DragOverlay, KeyboardSensor, PointerSensor, useDroppable } from '@dnd-kit/react'
import { useEffect } from 'react'
import styles from './tree.module.css'

type DropPosition = 'before' | 'inside' | 'after'
export type TreeDragData = { title?: string; drop?: { targetId: string; position: DropPosition } }
type TreeDrop = Pick<ReturnType<typeof useDroppable<TreeDragData>>, 'isDropTarget' | 'ref'>

export const treeSensors: Parameters<typeof DragDropProvider<TreeDragData>>[0]['sensors'] = [
  PointerSensor,
  KeyboardSensor.configure({
    preventActivation: (event, source) => event.key !== ' ' || event.target !== source.element
  })
]

export function useTreeDropTarget(targetId: string, position: DropPosition, disabled: boolean): TreeDrop {
  return useDroppable<TreeDragData>({
    id: 'drop:' + position + ':' + targetId,
    collisionDetector: pointerIntersection,
    data: { drop: { targetId, position } },
    disabled
  })
}

export function useTreeRowDrop(id: string, disabled: boolean, allowInside = true) {
  const before = useTreeDropTarget(id, 'before', disabled)
  const inside = useTreeDropTarget(id, 'inside', disabled || !allowInside)
  const after = useTreeDropTarget(id, 'after', disabled)
  const position = before.isDropTarget
    ? 'before'
    : inside.isDropTarget
      ? 'inside'
      : after.isDropTarget
        ? 'after'
        : undefined
  return { before, inside, after, position }
}

export function TreeDropZones({
  targets,
  allowInside = true
}: {
  targets: ReturnType<typeof useTreeRowDrop>
  allowInside?: boolean
}) {
  const positions: DropPosition[] = allowInside ? ['before', 'inside', 'after'] : ['before', 'after']
  return positions.map((position) => (
    <span
      key={position}
      className={`${styles.drop} ${styles[position]}${allowInside ? '' : ` ${styles.halfDrop}`}`}
      ref={targets[position].ref}
      aria-hidden="true"
    />
  ))
}

export function useOpenOnDragHover(
  open: boolean,
  hovering: boolean,
  id: string,
  setOpen: (id: string, open: boolean) => void
) {
  useEffect(() => {
    if (open || !hovering) return
    const timer = window.setTimeout(() => setOpen(id, true), 500)
    return () => window.clearTimeout(timer)
  }, [open, hovering, id, setOpen])
}

export function TreeDragOverlay() {
  return (
    <DragOverlay className={styles.overlay} dropAnimation={null}>
      {(source) => {
        const { title } = source.data
        return <span className={styles.ghost}>{typeof title === 'string' ? title : ''}</span>
      }}
    </DragOverlay>
  )
}
