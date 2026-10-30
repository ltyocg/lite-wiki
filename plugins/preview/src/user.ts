import { createContext, createElement, useContext, type ReactNode } from 'react'

export { createMdxComponents } from './mdx-components.ts'
export { previewCompilerVersion } from './preview-types.ts'

export type OpenDocument = (path: string) => boolean | Promise<boolean>
const navigationContext = createContext<OpenDocument | null>(null)

/** Preview 自己的用户 API，仅接收调用方提供的文档导航函数。 */
export function PreviewNavigationProvider({
                                            openDocument,
                                            children,
                                          }: {
  openDocument: OpenDocument
  children?: ReactNode
}) {
  return createElement(navigationContext.Provider, { value: openDocument }, children)
}

export function useOpenDocument(): (path: string) => Promise<boolean> {
  const openDocument = useContext(navigationContext)
  if (!openDocument) throw new Error('This component must be rendered inside a LiteWiki preview.')
  return async (path) => openDocument(path)
}
