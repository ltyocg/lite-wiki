import LiteWiki from 'lw://system/runtime/lite-wiki.js'
import type {ReactNode} from 'react'

export default function StoryLink({ children, path }: { children?: ReactNode; path: string }) {
  return (
    <button type="button" onClick={() => LiteWiki.openDocument(path)}>
      {children ?? path}
    </button>
  )
}
