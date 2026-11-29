import { type ComponentPropsWithoutRef, useContext } from 'react'
import { DocumentHrefContext } from './navigation.ts'

export function DocumentLink({
  path,
  children,
  ...props
}: Omit<ComponentPropsWithoutRef<'a'>, 'href'> & { path: string }) {
  const href = useContext(DocumentHrefContext)(path)
  return (
    <a {...props} href={href}>
      {children ?? path}
    </a>
  )
}
