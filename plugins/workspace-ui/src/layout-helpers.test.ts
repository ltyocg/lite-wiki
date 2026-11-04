import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
  WikiDomainServices
} from '@lite-wiki/wiki-domain/helpers'
import type { TFunction } from 'i18next'
import { expect, test } from 'vitest'
import { buildEditorState, buildPreviewWorkspace, createInitialWorkspaceState } from './layout-helpers.ts'

// newEntryTitleBase 会成为文档路径，fake 需要返回合法的文档名。
const t = ((key: string) => (key === '@lite-wiki/wiki-domain:newEntryTitleBase' ? '新建文档' : key)) as TFunction

function createDocument(): LiteWikiDocument {
  return {
    contentType: 'text/mdx',
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'document-id',
    kind: 'document',
    canonicalPath: '首页',
    parentId: null,
    slug: '首页',
    source: '# 首页',
    title: '首页',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

function createComponent(): LiteWikiUserComponentEntity {
  return {
    contentType: 'text/tsx',
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'component-id',
    kind: 'component',
    path: 'Button.tsx',
    previewSource: '<Button />',
    source: 'export default function Button() { return null }',
    title: 'Button.tsx',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

function createDomain(overrides: {
  activeEntityPath: string | null
  documents?: LiteWikiDocument[]
  userComponents?: LiteWikiUserComponentEntity[]
}): WikiDomainServices {
  return {
    createInitialWorkspace: () => ({
      activeEntityPath: overrides.activeEntityPath,
      documents: overrides.documents ?? [createDocument()],
      openEntityPaths: overrides.activeEntityPath ? [overrides.activeEntityPath] : [],
      userComponents: overrides.userComponents ?? [],
      userStyles: []
    }),
    createWikiEntityId: () => 'entity-id'
  } as unknown as WikiDomainServices
}

test('createInitialWorkspaceState 优先恢复已保存的会话状态', () => {
  const domain = createDomain({ activeEntityPath: '首页' })
  const saved = createInitialWorkspaceState({ domain, resources: [], saved: undefined, t })
  expect(createInitialWorkspaceState({ domain, resources: [], saved, t })).toBe(saved)
})

test('createInitialWorkspaceState 从资源构建初始工作区并定位活动文档', () => {
  const state = createInitialWorkspaceState({
    domain: createDomain({ activeEntityPath: '首页' }),
    resources: [],
    saved: undefined,
    t
  })
  expect(state.session.activeEntityPath).toBe('首页')
  expect(state.session.drafts.active.path).toBe('首页')
  expect(state.session.drafts.active.mode).toBe('edit')
  expect(state.session.navigatorState.isEditing).toBe(false)
  expect(state.session.navigatorState.sidebarTreeMode).toBe('documents')
  expect(state.session.openTabs).toStrictEqual(['首页'])
})

test('createInitialWorkspaceState 活动实体是组件时切换到组件树', () => {
  const state = createInitialWorkspaceState({
    domain: createDomain({ activeEntityPath: 'Button.tsx', userComponents: [createComponent()] }),
    resources: [],
    saved: undefined,
    t
  })
  expect(state.session.drafts.active.path).toBe('Button.tsx')
  expect(state.session.navigatorState.sidebarTreeMode).toBe('components')
})

test('createInitialWorkspaceState 空工作区进入新建草稿', () => {
  const state = createInitialWorkspaceState({
    domain: createDomain({ activeEntityPath: null, documents: [] }),
    resources: [],
    saved: undefined,
    t
  })
  expect(state.session.drafts.active.mode).toBe('new')
  expect(state.session.drafts.active.id).toBe('entity-id')
  expect(state.session.drafts.active.kind).toBe('document')
  expect(state.session.navigatorState.isEditing).toBe(true)
})

test('预览未修改的实体复用持久化集合，编辑草稿只更新对应集合', () => {
  const documents = [createDocument()]
  const userComponents = [createComponent()]
  const userStyles: LiteWikiUserStyleEntity[] = []
  for (const entity of [documents[0], userComponents[0]]) {
    const draft = buildEditorState(entity)
    const preview = buildPreviewWorkspace(documents, userComponents, userStyles, draft, t)
    expect(preview.activeEntity).toBe(entity)
    expect(preview.documents).toBe(documents)
    expect(preview.userComponents).toBe(userComponents)
    expect(preview.userStyles).toBe(userStyles)
  }
  const modified = buildPreviewWorkspace(
    documents,
    userComponents,
    userStyles,
    { ...buildEditorState(userComponents[0]), source: 'export default function Button() { return <button /> }' },
    t
  )
  expect(modified.documents).toBe(documents)
  expect(modified.userStyles).toBe(userStyles)
  expect(modified.userComponents).not.toBe(userComponents)
  expect(userComponents[0].source).toBe('export default function Button() { return null }')
})
