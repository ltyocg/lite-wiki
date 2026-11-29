import { createContext } from 'react'

export function pageHref(id: string, section?: string | null): string {
  const params = new URLSearchParams({ page: id })
  if (section) params.set('section', section)
  return '#' + params.toString()
}

export const DocumentHrefContext = createContext<(path: string) => string>((path) => path)
