import LiteWiki from '#lite-wiki/runtime'
import type {ReactNode} from 'react'

export default function StoryLink({
  children,
  path,
}: {
  children?: ReactNode
  path: string
}) {
  return (
    <button
      type="button"
      className="lw-content-link"
      onClick={() => LiteWiki.openDocument(path)}
    >
      {children ?? path}
    </button>
  )
}
