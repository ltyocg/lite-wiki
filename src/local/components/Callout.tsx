import type {ReactNode} from 'react'

const calloutToneClassNames = {
  danger: 'lw-callout--danger',
  info: 'lw-callout--info',
  success: 'lw-callout--success',
  warn: 'lw-callout--warn',
} satisfies Record<'info' | 'success' | 'warn' | 'danger', string>

export default function Callout({
  children,
  title,
  tone = 'info',
}: {
  children?: ReactNode
  title?: string
  tone?: 'info' | 'success' | 'warn' | 'danger'
}) {
  return (
    <aside className={['lw-callout', calloutToneClassNames[tone]].join(' ')}>
      {title ? <strong className="lw-callout__title">{title}</strong> : null}
      <div className="lw-callout__body">{children}</div>
    </aside>
  )
}
