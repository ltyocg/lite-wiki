import type { ReactNode } from 'react'

// 内容组件属于受控预览资源，不能直接导入插件源码；协议名需与 wiki-domain/protocol.ts 保持一致。
const openDocumentEventName = 'lite-wiki:open-document'
type OpenDocumentEvent = { path: string }

export default function StoryLink({ children, path }: { children?: ReactNode; path: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        window.dispatchEvent(
          new CustomEvent<OpenDocumentEvent>(openDocumentEventName, {
            detail: { path },
          }),
        )
      }}
    >
      {children ?? path}
    </button>
  )
}
