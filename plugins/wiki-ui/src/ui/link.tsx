import { type ComponentPropsWithoutRef, use } from 'react'
import { DocumentHrefContext } from './navigation.ts'

export function DocumentLink({
                               path,
                               children,
                               ...props
                             }: Omit<ComponentPropsWithoutRef<'a'>, 'href'> & { path: string }) {
  const href = use(DocumentHrefContext)(path)
  return (
    <a {...props} href={href}>
      {children ?? path}
    </a>
  )
}
