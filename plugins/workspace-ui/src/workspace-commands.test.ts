import type {
  LiteWikiDocument,
  LiteWikiEntity,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
  WikiDomainServices
} from '@lite-wiki/wiki-domain/helpers'
import { wikiDomainServices } from '@lite-wiki/wiki-domain/api'
import type { TFunction } from 'i18next'
import { expect, test } from 'vitest'
import { commitEditorDraft, openEntityCommand } from './workspace-commands.ts'
import { buildEditorState } from './workspace-helpers.ts'
import { workspaceReducer } from './workspace-reducer.ts'
import { createWorkspaceState } from './workspace-state.ts'

const t = ((key: string) => key) as TFunction

const domain = {
  normalizeTitle: (title: string) => title.trim(),
  createDocumentSlug: (title: string) => title,
  createDocumentPath: (path: string) => path,
  commitDocumentWorkspaceMutation: (input: { nextDocuments: LiteWikiDocument[]; userComponents: unknown[] }) => ({
    documents: input.nextDocuments,
    userComponents: input.userComponents,
    pathChanges: new Map<string, string>()
  }),
  resolveDocumentReferencePath: (path: string) => path
} as unknown as WikiDomainServices

test('提交新文档时草稿标签页原位替换为正式路径,其余标签页顺序不变', () => {
  const state = createWorkspaceState({
    activeEntityPath: '新建文档',
    documents: [],
    editorState: {
      contentType: 'text/mdx',
      id: 'editor-id',
      kind: 'document',
      mode: 'new',
      originalPath: null,
      parent: null,
      path: '新建文档',
      previewSource: '',
      source: '# 正文',
      title: '我的笔记'
    },
    isEditing: true,
    openTabs: ['a', '新建文档', 'b'],
    savedPageSignature: 'initial',
    sidebarTreeMode: 'documents',
    userComponents: [],
    userStyles: []
  })

  const result = commitEditorDraft(state, t, domain, '2026-01-01T00:00:00.000Z')
  expect(result).not.toBeNull()
  if (!result?.action || result.action.type !== 'entity/commit') return

  expect(result.action.activeEntityPath).toBe('我的笔记')
  expect(result.action.openTabs).toStrictEqual(['a', '我的笔记', 'b'])
})

test('打开标签时同一次状态更新就切换活动路径与草稿，重复打开活动标签保持状态不变', () => {
  const documents: LiteWikiDocument[] = ['首页', '运行时说明'].map((title) => ({
    id: title,
    kind: 'document',
    canonicalPath: title,
    title,
    slug: title,
    parentId: null,
    source: `# ${title}`,
    contentType: 'text/markdown',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }))
  const state = createWorkspaceState({
    activeEntityPath: '首页',
    documents,
    userComponents: [],
    userStyles: [],
    editorState: buildEditorState(documents[0]),
    isEditing: false,
    openTabs: ['首页', '运行时说明'],
    savedPageSignature: 'saved',
    sidebarTreeMode: 'documents'
  })
  const result = openEntityCommand(state, '运行时说明', t, domain)
  expect(result?.action?.type).toBe('session/open-existing')
  if (!result?.action) return
  const opened = workspaceReducer(state, result.action)
  expect(opened.session.activeEntityPath).toBe('运行时说明')
  expect(opened.session.drafts.active).toEqual(buildEditorState(documents[1]))
  expect(opened.domain).toBe(state.domain)
  expect(opened.session.openTabs).toBe(state.session.openTabs)
  expect(openEntityCommand(opened, '运行时说明', t, domain)).toBeNull()
})

test.each(['component', 'style'] as const)('提交 %s 源码复用无关集合与标签，保留实体身份和编辑状态', (kind) => {
  const userComponents: LiteWikiUserComponentEntity[] = [
    {
      id: 'component',
      kind: 'component',
      path: 'Button.tsx',
      title: 'Button.tsx',
      contentType: 'text/tsx',
      source: 'export default function Button() { return null }',
      previewSource: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
  ]
  const userStyles: LiteWikiUserStyleEntity[] = [
    {
      id: 'style',
      kind: 'style',
      path: 'Button.module.css',
      title: 'Button.module.css',
      contentType: 'text/css',
      source: '.root { color: red }',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
  ]
  const entity: LiteWikiEntity = kind === 'component' ? userComponents[0] : userStyles[0]
  const state = createWorkspaceState({
    activeEntityPath: entity.path,
    documents: [],
    userComponents,
    userStyles,
    editorState: { ...buildEditorState(entity), source: '已修改' },
    isEditing: true,
    openTabs: ['其他文档', entity.path],
    savedPageSignature: 'saved',
    sidebarTreeMode: 'components'
  })
  const result = commitEditorDraft(state, t, wikiDomainServices, '2026-01-02T00:00:00.000Z', { keepEditing: true })
  expect(result?.action?.type).toBe('entity/commit')
  if (!result?.action || result.action.type !== 'entity/commit') return
  const action = result.action
  expect(action.documents).toBe(state.domain.documents)
  expect(action.openTabs).toBe(state.session.openTabs)
  expect(action.isEditing).toBe(true)
  const updated = kind === 'component' ? action.userComponents[0] : action.userStyles[0]
  expect(updated.id).toBe(entity.id)
  expect(updated.createdAt).toBe(entity.createdAt)
  expect(updated.source).toBe('已修改')
  expect(updated.updatedAt).toBe('2026-01-02T00:00:00.000Z')
  if (kind === 'component') expect(action.userStyles).toBe(userStyles)
  else expect(action.userComponents).toBe(userComponents)
})

test('提交父文档重命名时原位更新已打开的后代标签', () => {
  const documents: LiteWikiDocument[] = [
    {
      id: 'root',
      title: '首页',
      slug: '首页',
      canonicalPath: '首页',
      parentId: null,
      kind: 'document',
      contentType: 'text/markdown',
      source: '# 首页',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    },
    {
      id: 'child',
      title: '子页',
      slug: '子页',
      canonicalPath: '首页/子页',
      parentId: 'root',
      kind: 'document',
      contentType: 'text/markdown',
      source: '# 子页',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
  ]
  const state = createWorkspaceState({
    activeEntityPath: '首页',
    documents,
    userComponents: [],
    userStyles: [],
    editorState: { ...buildEditorState(documents[0]), title: '新首页' },
    isEditing: true,
    openTabs: ['帮助', '首页/子页', '首页'],
    savedPageSignature: 'saved',
    sidebarTreeMode: 'documents'
  })
  const result = commitEditorDraft(state, t, wikiDomainServices, '2026-01-02T00:00:00.000Z')
  expect(result?.action?.type).toBe('entity/commit')
  if (!result?.action || result.action.type !== 'entity/commit') return
  expect(result.action.openTabs).toEqual(['帮助', '新首页/子页', '新首页'])
  expect(result.action.userComponents).toBe(state.domain.userComponents)
  expect(result.action.userStyles).toBe(state.domain.userStyles)
  expect(state.session.openTabs).toEqual(['帮助', '首页/子页', '首页'])
})
