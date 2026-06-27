import type {ReactNode} from 'react'

export default function TwoColumns({children}: {children?: ReactNode}) {
  return <section className="lw-two-columns">{children}</section>
}
