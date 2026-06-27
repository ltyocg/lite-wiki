import type {ReactNode} from 'react'

export default function Callout({
  children,
  title,
}: {
  children?: ReactNode
  title?: string
}) {
  return (
    <aside>
      {title ? <strong>{title}</strong> : null}
      <div>{children}</div>
    </aside>
  )
}
