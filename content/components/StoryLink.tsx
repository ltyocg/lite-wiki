import type { ReactNode } from 'react'
import { useOpenDocument } from '@lite-wiki/preview/user'

export default function StoryLink({ children, path }: { children?: ReactNode; path: string }) {
  const openDocument = useOpenDocument()
  return (
    <button
      type="button"
      onClick={() => {
        void openDocument(path)
      }}
    >
      {children ?? path}
    </button>
  )
}
