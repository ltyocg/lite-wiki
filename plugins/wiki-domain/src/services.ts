import { createDocumentId } from './document-id.ts'
import { normalizeTitle } from './wiki-content.ts'
import {
  createComponentPath,
  createUniqueComponentPath,
  getComponentFileName,
  getComponentRelativePath,
} from './wiki-paths.ts'

export const wikiDomainServices = {
  createComponentPath,
  createDocumentId,
  createUniqueComponentPath,
  getComponentFileName,
  getComponentRelativePath,
  normalizeTitle,
} as const

export type WikiDomainServices = typeof wikiDomainServices
