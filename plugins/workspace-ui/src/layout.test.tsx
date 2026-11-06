import { type ApplicationHost, type ApplicationShellContext, ResourceStore } from '@lite-wiki/core'
import type { PreviewProvider } from '@lite-wiki/preview/api'
import { wikiDomainServices } from '@lite-wiki/wiki-domain/api'
import {
  createWikiEntityId,
  type LiteWikiDocument,
  type LiteWikiUserComponentEntity
} from '@lite-wiki/wiki-domain/helpers'
import { createInstance } from 'i18next'
import { JSDOM } from 'jsdom'
import { act, createElement, type FormEvent } from 'react'
import { expect, test, vi } from 'vitest'
import { installAdoptedStyleSheetsStub } from '../../../scripts/lib/dom-stubs.ts'
import { createWorkspaceNavigation, createWorkspaceUiActions } from './api.ts'
import mountWorkspaceUi from './layout.tsx'
import { buildEditorState, createPageSnapshotSignature } from './workspace-helpers.ts'
import { createWorkspaceState } from './workspace-state.ts'

const probe = vi.hoisted(() => {
  const counters = { requirementUpdates: 0, tabRenders: 0 }
  return {
    counters,
    t: (key: string) => {
      if (key === 'openTabsLabel') counters.tabRenders++
      return key
    }
  }
})

vi.mock('react-i18next', () => ({
  initReactI18next: {
    init() {
    }
  },
  useTranslation: () => ({ t: probe.t })
}))
vi.mock('./components/LayoutSidebar.tsx', () => ({ default: () => null }))
vi.mock('./use-sidebar-tree.ts', () => ({
  useComponentSidebarTree: () => ({ api: {}, nodes: [] }),
  useDocumentSidebarTree: () => ({ api: {}, nodes: [] })
}))
vi.mock('./components/CodeEditor.tsx', () => ({
  CodeEditor: ({
                 ariaLabel,
                 onChange,
                 readOnly,
                 value
               }: Parameters<typeof import('./components/CodeEditor.tsx').CodeEditor>[0]) =>
    createElement('textarea', {
      'aria-label': ariaLabel,
      onInput: (event: FormEvent<HTMLTextAreaElement>) => onChange(event.currentTarget.value),
      readOnly,
      value
    })
}))
vi.mock('./workspace-update.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./workspace-update.ts')>()
  return {
    ...original,
    updateWorkspace: (...args: Parameters<typeof original.updateWorkspace>) => {
      // 限制故障版本的反馈次数，让回归测试可以明确失败而不是无限运行。
      if (args[1]?.preview?.componentPreviewRequirement !== undefined && ++probe.counters.requirementUpdates > 20)
        return args[0]
      return original.updateWorkspace(...args)
    }
  }
})

test.each([true, false])('组件预览需求为 %s 时，标签切换和状态回写不会反复编译', async (hasParameters) => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'https://lite-wiki.test/' })
  installAdoptedStyleSheetsStub(dom.window.document)
  const descriptors = new Map<string, PropertyDescriptor | undefined>()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: name === 'IS_REACT_ACT_ENVIRONMENT' ? true : Reflect.get(dom.window, name)
    })
  }
  probe.counters.requirementUpdates = 0
  probe.counters.tabRenders = 0
  const document: LiteWikiDocument = {
    canonicalPath: '运行时说明',
    contentType: 'text/markdown',
    createdAt: '2026-01-01T00:00:00.000Z',
    id: createWikiEntityId(),
    kind: 'document',
    parentId: null,
    slug: '运行时说明',
    source: '# 运行时说明',
    title: '运行时说明',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
  const component: LiteWikiUserComponentEntity = {
    contentType: 'text/tsx',
    createdAt: document.createdAt,
    id: createWikiEntityId(),
    kind: 'component',
    path: 'StoryLink.tsx',
    previewSource: 'export default { props: { path: \'运行时说明\' } }',
    source: 'export default function StoryLink({ path }) { return <button>{path}</button> }',
    title: 'StoryLink.tsx',
    updatedAt: document.updatedAt
  }
  const relatedDocument = {
    ...document,
    id: createWikiEntityId(),
    canonicalPath: '帮助文档',
    title: '帮助文档',
    slug: '帮助文档'
  }
  const openTabs = [document.canonicalPath, component.path, relatedDocument.canonicalPath]
  const collections = { documents: [document, relatedDocument], userComponents: [component], userStyles: [] }
  const savedWorkspace = createWorkspaceState({
    ...collections,
    activeDraft: buildEditorState(document),
    activeEntityPath: document.canonicalPath,
    isEditing: false,
    openTabs,
    savedPageSignature: createPageSnapshotSignature(collections),
    sidebarTreeMode: 'documents'
  })
  const compile = vi.fn<PreviewProvider['compileEntityForPreview']>(async ({ currentEntity }) => ({
    componentHasParameters: currentEntity.kind === 'component' ? hasParameters : null,
    componentPreviewNotice: null,
    default: () => createElement('p', { 'data-preview-path': currentEntity.path }, currentEntity.source)
  }))
  const resources = new ResourceStore([])
  const localization = createInstance()
  await localization.init({ lng: 'zh-CN', resources: {} })
  const application = { localization } as ApplicationHost
  const navigation = createWorkspaceNavigation()
  const controller = new AbortController()
  const cleanups: (() => void)[] = []
  const context: ApplicationShellContext = {
    application,
    host: { listPlugins: () => [] },
    signal: controller.signal,
    state: { workspace: savedWorkspace },
    lifecycle: {
      reason: 'dispose',
      onDispose: (cleanup) => {
        cleanups.push(cleanup)
      }
    }
  }
  const click = async (selector: string) => {
    const element = dom.window.document.querySelector<HTMLButtonElement>(selector)
    expect(element).not.toBeNull()
    await act(async () => {
      element!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
  }
  const clickButton = async (label: string) => {
    const element = [...dom.window.document.querySelectorAll('button')].find((button) => button.textContent === label)
    expect(element).toBeDefined()
    await act(async () => {
      element!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
  }
  const componentCalls = () => compile.mock.calls.filter(([request]) => request.currentEntity.kind === 'component')
  const tabTextMutations: MutationRecord[] = []
  const observer = new dom.window.MutationObserver((records) => {
    tabTextMutations.push(
      ...records.filter((record) => record.type === 'characterData' || record.attributeName === 'title')
    )
  })
  try {
    await act(() =>
      mountWorkspaceUi(context, {
        application,
        actions: createWorkspaceUiActions({ wikiDomain: wikiDomainServices }),
        navigation,
        resources,
        preview: {
          compileEntityForPreview: compile,
          createResourceSrc: () => null,
          dispose() {
          }
        }
      })
    )
    const initialPreviewCalls = compile.mock.calls.length
    const initialTabRenders = probe.counters.tabRenders
    const initialWorkspace = context.state.workspace
    await click('nav button[title="运行时说明"]')
    expect(context.state.workspace).toBe(initialWorkspace)
    await clickButton('edit')
    expect(compile.mock.calls).toHaveLength(initialPreviewCalls)
    await clickButton('cancel')
    expect(compile.mock.calls).toHaveLength(initialPreviewCalls)
    expect(probe.counters.tabRenders).toBe(initialTabRenders)

    const tabButtons = [...dom.window.document.querySelectorAll('nav button')]
    observer.observe(dom.window.document.querySelector('nav')!, {
      subtree: true,
      attributes: true,
      characterData: true
    })
    const beforeSwitch = compile.mock.calls.length
    await click('nav button[title="StoryLink.tsx"]')
    expect(tabTextMutations).toHaveLength(0)
    expect([...dom.window.document.querySelectorAll('nav button')]).toEqual(tabButtons)
    expect(
      compile.mock.calls.slice(beforeSwitch).every(([request]) => request.currentEntity.kind === 'component')
    ).toBe(true)
    expect(dom.window.document.querySelector('[data-preview-path="StoryLink.tsx"]')?.textContent).toBe(component.source)
    // StrictMode 会为新挂载的组件执行两次 effect；状态回写不应再触发编译。
    expect(componentCalls()).toHaveLength(2)
    expect(probe.counters.requirementUpdates).toBeLessThan(20)

    const componentTabRenders = probe.counters.tabRenders
    await click('nav button[title="StoryLink.tsx"]')
    await clickButton('edit')
    expect(componentCalls()).toHaveLength(2)
    expect(probe.counters.tabRenders).toBe(componentTabRenders)

    const editor = dom.window.document.querySelector<HTMLTextAreaElement>('textarea[aria-label="entryEditorAriaLabel"]')
    expect(editor).not.toBeNull()
    const source = 'export default function StoryLink() { return <button>已更新</button> }'
    await act(async () => {
      editor!.value = source
      editor!.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    expect(componentCalls().filter(([request]) => request.currentEntity.source === source)).toHaveLength(1)
    expect(componentCalls()).toHaveLength(3)
    expect(dom.window.document.querySelector('[data-preview-path="StoryLink.tsx"]')?.textContent).toBe(source)
    expect(probe.counters.tabRenders).toBe(componentTabRenders)

    await clickButton('saveEntry')
    const saved = context.state.workspace as ReturnType<typeof createWorkspaceState>
    expect(saved.domain.userComponents[0].source).toBe(source)
    expect(saved.session.activeEntityPath).toBe(component.path)
    expect(saved.session.openTabs).toEqual(openTabs)

    await click('nav button[title="运行时说明"]')
    const beforeDocumentEdit = compile.mock.calls.length
    await clickButton('edit')
    expect(compile.mock.calls).toHaveLength(beforeDocumentEdit)
    const documentSource = '# 已修改的文档'
    const documentEditor = dom.window.document.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="entryEditorAriaLabel"]'
    )!
    await act(async () => {
      documentEditor.value = documentSource
      documentEditor.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    expect(compile.mock.calls.slice(beforeDocumentEdit)).toHaveLength(1)
    expect(compile.mock.calls.at(-1)?.[0].currentEntity.source).toBe(documentSource)
    expect(dom.window.document.querySelector('[data-preview-path="运行时说明"]')?.textContent).toBe(documentSource)
  } finally {
    observer.disconnect()
    await act(async () => {
      cleanups.forEach((cleanup) => cleanup())
      controller.abort()
    })
    navigation.dispose()
    dom.window.close()
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
