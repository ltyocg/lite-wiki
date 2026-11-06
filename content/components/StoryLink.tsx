import { useOpenDocument } from '@lite-wiki/workspace-ui/user'
import type { ReactNode } from 'react'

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
