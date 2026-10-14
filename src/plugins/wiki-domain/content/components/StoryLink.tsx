import type { ReactNode } from 'react'

const openDocumentEventName = 'lite-wiki:open-document'

export default function StoryLink({ children, path }: { children?: ReactNode; path: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        window.dispatchEvent(new CustomEvent(openDocumentEventName, { detail: { path } }))
      }}
    >
      {children ?? path}
    </button>
  )
}
