import { type Resource, ResourceStore } from '@lite-wiki/core'
import { expect, test } from 'vitest'
import {
  assertUniqueContentPaths,
  buildDocumentCanonicalPathMap,
  commitDocumentWorkspaceMutation,
  createComponentPath,
  createInitialComponentSource,
  deleteDocumentFromWorkspace,
  documentsBundleId,
  getComponentExportName,
  type LiteWikiDocument,
  type LiteWikiUserComponentEntity,
  type LiteWikiUserStyleEntity,
  readWorkspaceResources,
  syncWorkspaceResources
} from './helpers.ts'

const rootId = '55VqPoJH29YOgBbKhNNufG'
const childId = '0SIiyZQZkcsR1Sl5xf21Vd'
const grandchildId = '3naDMTMm6O7AbOxXMbxspR'
const componentId = '$:/components/Button.tsx'
const styleId = '$:/components/styles/theme.module.css'

test('文档身份、路径、父子关系和内容 Bundle 存取模型', () => {
  expect(createComponentPath('a/b/C.tsx')).toBe('a/b/C.tsx')
  expect(() => createComponentPath('a/B.tsx/c.tsx')).toThrow(/cannot be files/)
  expect(() => createComponentPath('a//B.tsx')).toThrow(/empty segments/)
  expect(() => assertUniqueContentPaths(['A.tsx', 'B.tsx', 'A.tsx'])).toThrow(/Duplicate content path/)
  assertUniqueContentPaths(['A.tsx', 'B.tsx', 'styles/A.module.css'])

  const previousDocuments: LiteWikiDocument[] = [
    createDocument({
      id: rootId,
      slug: '旧首页',
      canonicalPath: '旧首页',
      parentId: null,
      title: '旧首页'
    }),
    createDocument({
      id: childId,
      slug: '子页',
      canonicalPath: '旧首页/子页',
      parentId: rootId,
      title: '子页'
    }),
    createDocument({
      id: grandchildId,
      slug: '更深一层',
      canonicalPath: '旧首页/子页/更深一层',
      parentId: childId,
      title: '更深一层'
    })
  ]

  const referenceComponent = createComponent('[子页](<旧首页/子页>)')

  const initialComponentSource = createInitialComponentSource('UserComponent')
  expect(initialComponentSource).toMatch(/export default function UserComponent\(\)/)
  expect(initialComponentSource).toMatch(/<div \/>/)
  expect(initialComponentSource).not.toMatch(/<div><\/button>/)
  expect(() => getComponentExportName('123 button')).toThrow(/valid function name/)
  expect(() => getComponentExportName('新建组件')).toThrow(/valid function name/)
  expect(() => getComponentExportName('default')).toThrow(/valid function name/)

  const renamedDocuments = previousDocuments.map((document) =>
    document.id === rootId
      ? { ...document, slug: '新首页', title: '新首页' }
      : document.id === childId
        ? { ...document, source: '[返回](旧首页#顶部)' }
        : document
  )
  const boundaryReferenceComponent = createComponent(
    ['[精确](旧首页/子页#章节)', '[带空格](<旧首页/子页>)', 'not旧首页/子页', '旧首页/子页-extra', '旧首页/子页'].join(
      '\n'
    ),
    '<DocumentLink path="旧首页/子页">旧首页/子页</DocumentLink>'
  )
  const renamedWorkspace = commitDocumentWorkspaceMutation({
    nextDocuments: renamedDocuments,
    previousDocuments,
    updatedAt: '2026-10-14T00:00:00.000Z',
    userComponents: [referenceComponent, boundaryReferenceComponent]
  })

  expect(renamedWorkspace.documents.map((document) => document.canonicalPath)).toStrictEqual([
    '新首页',
    '新首页/子页',
    '新首页/子页/更深一层'
  ])
  expect(renamedWorkspace.documents[1]?.updatedAt).toBe('2026-10-14T00:00:00.000Z')
  expect(renamedWorkspace.userComponents[0]?.source).toBe('[子页](新首页/子页)')
  expect(renamedWorkspace.documents[1]?.source).toBe('[返回](新首页#顶部)')
  expect(renamedWorkspace.userComponents[1]?.source).toBe(
    ['[精确](新首页/子页#章节)', '[带空格](新首页/子页)', 'not旧首页/子页', '旧首页/子页-extra', '旧首页/子页'].join(
      '\n'
    )
  )
  expect(renamedWorkspace.userComponents[1]?.previewSource).toBe(
    '<DocumentLink path="新首页/子页">旧首页/子页</DocumentLink>'
  )

  const spacedPreviousDocuments = previousDocuments.map((document) => {
    if (document.id === rootId) return { ...document, canonicalPath: '旧 首页', slug: '旧 首页' }
    if (document.id === childId) return { ...document, canonicalPath: '旧 首页/子页' }
    return { ...document, canonicalPath: '旧 首页/子页/更深一层' }
  })
  const spacedNextDocuments = spacedPreviousDocuments.map((document) =>
    document.id === rootId ? { ...document, slug: '新 首页', title: '新 首页' } : document
  )
  const encodedReferenceComponent = createComponent(
    '<DocumentLink path="旧 首页/子页" />',
    '<DocumentLink path="旧%20首页/子页" />'
  )
  const spacedRenameWorkspace = commitDocumentWorkspaceMutation({
    nextDocuments: spacedNextDocuments,
    previousDocuments: spacedPreviousDocuments,
    updatedAt: '2026-10-12T00:00:00.000Z',
    userComponents: [encodedReferenceComponent]
  })
  expect(spacedRenameWorkspace.userComponents[0]?.source).toBe('<DocumentLink path="新 首页/子页" />')
  expect(spacedRenameWorkspace.userComponents[0]?.previewSource).toBe('<DocumentLink path="新 首页/子页" />')

  const spacedLinkComponent = createComponent('[链接](<旧 首页/子页>)')
  const spacedLinkWorkspace = commitDocumentWorkspaceMutation({
    nextDocuments: spacedNextDocuments,
    previousDocuments: spacedPreviousDocuments,
    updatedAt: '2026-10-12T00:00:00.000Z',
    userComponents: [spacedLinkComponent]
  })
  expect(spacedLinkWorkspace.userComponents[0]?.source).toBe('[链接](<新 首页/子页>)')

  const movedDocuments = previousDocuments.map((document) =>
    document.id === childId ? { ...document, parentId: null } : document
  )
  const movedWorkspace = commitDocumentWorkspaceMutation({
    nextDocuments: movedDocuments,
    previousDocuments,
    updatedAt: '2026-10-12T00:00:00.000Z',
    userComponents: [referenceComponent]
  })

  expect(movedWorkspace.documents.map((document) => document.canonicalPath)).toStrictEqual([
    '旧首页',
    '子页',
    '子页/更深一层'
  ])
  expect(movedWorkspace.userComponents[0]?.source).toBe('[子页](子页)')

  expect(() =>
    commitDocumentWorkspaceMutation({
      nextDocuments: previousDocuments.map((document) =>
        document.id === rootId ? { ...document, parentId: grandchildId } : document
      ),
      previousDocuments,
      updatedAt: '2026-10-12T00:00:00.000Z',
      userComponents: []
    })
  ).toThrow(/has a cycle/)

  let deleteError: unknown
  try {
    deleteDocumentFromWorkspace(previousDocuments, rootId)
  } catch (error) {
    deleteError = error
  }
  expect((deleteError as { translationKey?: string } | null)?.translationKey).toBe(
    '@lite-wiki/wiki-domain:documentHasChildren'
  )
  expect(deleteError).toBeInstanceOf(Error)
  expect(deleteDocumentFromWorkspace(previousDocuments, grandchildId).length).toBe(2)

  expect(() =>
    buildDocumentCanonicalPathMap([
      { id: rootId, slug: '首页', parentId: null },
      { id: childId, slug: '首页', parentId: null }
    ])
  ).toThrow(/Duplicate document path/)

  const resourceStore = new ResourceStore([])
  const styleEntity: LiteWikiUserStyleEntity = {
    contentType: 'text/css',
    createdAt: '2026-10-12T00:00:00.000Z',
    id: styleId,
    kind: 'style',
    path: 'styles/theme.module.css',
    source: '.title { color: red; }',
    title: 'styles/theme.module.css',
    updatedAt: '2026-10-12T00:00:00.000Z'
  }
  syncWorkspaceResources(resourceStore, {
    documents: previousDocuments,
    userComponents: [referenceComponent],
    userStyles: [styleEntity],
    userDirectories: []
  })
  expect(resourceStore.getBundle(documentsBundleId)?.entries.map((entry) => entry.id)).toStrictEqual([
    rootId,
    childId,
    grandchildId
  ])
  const persistedItems = resourceStore.exportItems()
  expect(persistedItems.filter((item) => 'bundleType' in item).map((item) => item.id)).toStrictEqual([
    documentsBundleId
  ])
  expect(persistedItems.filter((item) => !('bundleType' in item)).map((item) => item.id)).toStrictEqual([
    componentId,
    styleId
  ])
  expect(resourceStore.getResource(componentId)?.fields.title).toBe('Button.tsx')
  expect(resourceStore.getResource(styleId)?.fields.title).toBe('styles/theme.module.css')

  const persistedResources = readWorkspaceResources(resourceStore)
  const persistedComponent = persistedResources
    .map((record) => (record.fields.resourceType === 'component' ? record : null))
    .find(Boolean) as Resource
  expect(persistedComponent.id).toBe(componentId)

  const updatedDocuments = previousDocuments.map((document) =>
    document.id === rootId ? { ...document, source: '# 已更新', updatedAt: '2026-10-15T00:00:00.000Z' } : document
  )
  syncWorkspaceResources(resourceStore, {
    documents: updatedDocuments,
    userComponents: [referenceComponent],
    userStyles: [styleEntity],
    userDirectories: []
  })
  expect(resourceStore.getResource(rootId)?.createdAt).toBe('2026-10-12T00:00:00.000Z')
  expect(resourceStore.getResource(rootId)?.content.data).toBe('# 已更新')

  syncWorkspaceResources(resourceStore, {
    documents: updatedDocuments.filter((document) => document.id !== rootId),
    userComponents: [referenceComponent],
    userStyles: [],
    userDirectories: []
  })
  expect(resourceStore.getResource(rootId)).toBe(null)
  expect(resourceStore.getBundle(documentsBundleId)?.entries.map((entry) => entry.id)).toStrictEqual([
    childId,
    grandchildId
  ])
  expect(resourceStore.getResource(styleId)).toBe(null)
  expect(resourceStore.getResource(componentId)?.id).toBe(componentId)
})

function createDocument(options: {
  canonicalPath: string
  id: string
  parentId: string | null
  slug: string
  title: string
}): LiteWikiDocument {
  return {
    canonicalPath: options.canonicalPath,
    contentType: 'text/markdown',
    createdAt: '2026-10-12T00:00:00.000Z',
    id: options.id,
    kind: 'document',
    parentId: options.parentId,
    slug: options.slug,
    source: '',
    title: options.title,
    updatedAt: '2026-10-12T00:00:00.000Z'
  }
}

function createComponent(source: string, previewSource = ''): LiteWikiUserComponentEntity {
  return {
    contentType: 'text/tsx',
    createdAt: '2026-10-12T00:00:00.000Z',
    id: componentId,
    kind: 'component',
    path: createComponentPath('Button.tsx'),
    previewSource,
    source,
    title: 'Button.tsx',
    updatedAt: '2026-10-12T00:00:00.000Z'
  }
}
