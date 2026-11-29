import { type ComponentPropsWithoutRef, type ComponentType, createContext, useContext } from 'react'

type MdxComponents = {
  a?: ComponentType<ComponentPropsWithoutRef<'a'>>
  img?: ComponentType<ComponentPropsWithoutRef<'img'>>
}

export const MdxComponentsContext = createContext<MdxComponents>({})

/** 接收当前阅读器的元素映射，包括由其他文档导入的 MDX。 */
export function useMDXComponents(): MdxComponents {
  return useContext(MdxComponentsContext)
}
