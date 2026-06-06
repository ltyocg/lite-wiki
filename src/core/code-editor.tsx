import useColorScheme from '$:/core/ui/hooks/useColorScheme.ts'
import {parseDocumentReference} from '$:/features/wiki/lib/wiki-paths.ts'
import {type CompletionContext, type CompletionResult, completionStatus, pickedCompletion, startCompletion} from '@codemirror/autocomplete'
import {autoCloseTags} from '@codemirror/lang-html'
import {commonmarkLanguage, markdown} from '@codemirror/lang-markdown'
import {EditorState} from '@codemirror/state'
import {oneDark} from '@codemirror/theme-one-dark'
import {EditorView, hoverTooltip, placeholder as cmPlaceholder} from '@codemirror/view'
import {basicSetup} from 'codemirror'
import {type CSSProperties, useEffect, useRef} from 'react'

const codeEditorShellClassName = 'lw-code-editor'
const docReferencePattern = /doc:[^\n\r)\]"'`<>]*$/
const docReferenceBoundaryPattern = /[A-Za-z0-9]/
const docReferenceHoverPattern = /doc:[A-Za-z0-9]+(?:#[^\s)\]"'`<>]*)?/g
const docReferencePrefix = 'doc:'

type DocumentCompletion = {
  id: string
  path: `doc:${string}`
  title: string
}

export function CodeEditor({ariaLabel, contentType, documentCompletions = [], minHeight, onChange, placeholder, value}: {
  ariaLabel: string
  contentType: 'text/jsx' | 'text/markdown' | 'text/mdx' | 'text/tsx'
  documentCompletions?: DocumentCompletion[]
  minHeight?: string
  onChange: (value: string) => void
  placeholder?: string
  value: string
}) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const applyingExternalValueRef = useRef(false)
  const valueRef = useRef(value)
  const [colorScheme] = useColorScheme()
  onChangeRef.current = onChange
  valueRef.current = value

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const state = EditorState.create({
      doc: valueRef.current,
      extensions: [
        basicSetup,
        EditorView.lineWrapping,
        ...(colorScheme === 'dark' ? [oneDark] : []),
        editorThemeExtension,
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || applyingExternalValueRef.current) return
          onChangeRef.current(update.state.doc.toString())

          if (
            documentCompletions.length > 0
            && !update.transactions.some((transaction) => transaction.annotation(pickedCompletion))
            && shouldStartDocumentCompletion(contentType, update.state)
            && completionStatus(update.state) !== 'active'
          ) {
            startCompletion(update.view)
          }
        }),
        EditorView.contentAttributes.of({'aria-label': ariaLabel}),
        createLanguageExtension(contentType, documentCompletions),
        ...(placeholder ? [cmPlaceholder(placeholder)] : [])
      ]
    })

    const view = new EditorView({parent: host, state})
    editorRef.current = view

    return () => {
      editorRef.current = null
      view.destroy()
    }
  }, [ariaLabel, colorScheme, contentType, documentCompletions, placeholder])

  useEffect(() => {
    const view = editorRef.current
    if (!view) return
    const currentValue = view.state.doc.toString()
    if (currentValue === value) return

    applyingExternalValueRef.current = true
    view.dispatch({
      changes: {
        from: 0,
        to: currentValue.length,
        insert: value
      }
    })
    applyingExternalValueRef.current = false
  }, [value])

  return (
    <div
      ref={hostRef}
      className={codeEditorShellClassName}
      style={{'--editor-min-height': minHeight ?? '360px'} as CSSProperties}
    />
  )
}

const editorThemeExtension = EditorView.theme({
  '.cm-tooltip': {
    borderColor: 'light-dark(#cbd5e1, #334155)',
    backgroundColor: 'light-dark(#ffffff, #0f1a2b)',
    boxShadow: '0 18px 42px light-dark(rgba(15, 23, 42, 0.14), rgba(2, 6, 23, 0.52))',
    color: 'light-dark(#0f172a, #e2e8f0)',
  },
  '.cm-tooltip-autocomplete ul li': {
    color: 'light-dark(#0f172a, #8fa4c2)',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    backgroundColor: 'light-dark(#dbeafe, #93c5fd)',
    color: 'light-dark(#0f172a, #08111f)',
    boxShadow: 'inset 0 0 0 1px light-dark(rgb(37, 99, 235, 0.24), rgb(219, 234, 254, 0.82))',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected] .cm-completionDetail': {
    color: 'light-dark(#1d4ed8, #1d4ed8)',
  },
  '.cm-completionIcon': {
    color: 'light-dark(#475569, #93a9c9)',
  },
  '.cm-completionDetail': {
    color: 'light-dark(#475569, #64748b)',
    opacity: '1',
  }
})

function createLanguageExtension(
  contentType: 'text/jsx' | 'text/markdown' | 'text/mdx' | 'text/tsx',
  documentCompletions: DocumentCompletion[],
) {
  if (contentType === 'text/markdown' || contentType === 'text/mdx') {
    return [
      markdown(),
      autoCloseTags,
      createDocumentHoverTooltip(documentCompletions),
      commonmarkLanguage.data.of({
        autocomplete: createDocumentLinkCompletionSource(documentCompletions)
      })
    ]
  }

  return []
}

function createDocumentLinkCompletionSource(documentCompletions: DocumentCompletion[]) {
  const sortedDocuments = [...documentCompletions]
    .sort((left, right) => (
      left.title.localeCompare(right.title)
      || left.id.localeCompare(right.id)
    ))

  return (context: CompletionContext) => {
    const match = matchDocumentCompletionQuery(context.state, context.pos)
    if (!match) {
      return null
    }

    const query = context.state.sliceDoc(match.queryFrom, match.queryTo)

    return {
      from: match.queryFrom,
      to: match.queryTo,
      filter: false,
      options: buildDocumentCompletionOptions(sortedDocuments, query),
      update(current: CompletionResult, _from: number, _to: number, nextContext: CompletionContext) {
        const nextMatch = matchDocumentCompletionQuery(nextContext.state, nextContext.pos)
        if (!nextMatch) {
          return null
        }

        const nextQuery = nextContext.state.sliceDoc(nextMatch.queryFrom, nextMatch.queryTo)

        return {
          ...current,
          from: nextMatch.queryFrom,
          to: nextMatch.queryTo,
          options: buildDocumentCompletionOptions(sortedDocuments, nextQuery)
        }
      }
    }
  }
}

function createDocumentHoverTooltip(documentCompletions: DocumentCompletion[]) {
  const documentTitleByPath = new Map(
    documentCompletions.map((document) => [document.path, document.title] as const)
  )

  return hoverTooltip((view, pos, side) => {
    const match = findDocumentReferenceAt(view.state, pos, side)
    if (!match) {
      return null
    }

    const title = documentTitleByPath.get(match.path)
    if (!title) {
      return null
    }

    return {
      pos: match.from,
      end: match.to,
      create() {
        const dom = document.createElement('div')
        const titleElement = document.createElement('strong')
        const pathElement = document.createElement('div')

        titleElement.textContent = title
        pathElement.textContent = match.path
        pathElement.style.opacity = '0.72'
        pathElement.style.fontSize = '0.85em'

        dom.append(titleElement, pathElement)

        return {dom}
      }
    }
  })
}

function shouldStartDocumentCompletion(
  contentType: 'text/jsx' | 'text/markdown' | 'text/mdx' | 'text/tsx',
  state: EditorState,
): boolean {
  if (contentType !== 'text/markdown' && contentType !== 'text/mdx') {
    return false
  }

  const selection = state.selection.main
  if (!selection.empty) {
    return false
  }

  return matchDocumentCompletionQuery(state, selection.from) !== null
}

function findDocumentReferenceAt(
  state: EditorState,
  pos: number,
  side: -1 | 1,
): {
  from: number
  path: `doc:${string}`
  to: number
} | null {
  const line = state.doc.lineAt(pos)

  for (const match of line.text.matchAll(docReferenceHoverPattern)) {
    const value = match[0]
    const start = line.from + (match.index ?? 0)
    const end = start + value.length
    const containsPosition = pos > start && pos < end
      || (pos === start && side > 0)
      || (pos === end && side < 0)

    if (!containsPosition) {
      continue
    }

    const reference = parseDocumentReference(value)
    if (!reference) {
      continue
    }

    return {
      from: start,
      path: reference.path,
      to: end
    }
  }

  return null
}

function matchDocumentCompletionQuery(
  state: EditorState,
  cursor: number,
): {
  queryFrom: number
  queryTo: number
} | null {
  const line = state.doc.lineAt(cursor)
  const beforeCursor = line.text.slice(0, cursor - line.from)
  const match = beforeCursor.match(docReferencePattern)
  if (!match) {
    return null
  }

  const matchStart = beforeCursor.length - match[0].length
  const previousCharacter = matchStart > 0 ? beforeCursor[matchStart - 1] : ''
  if (docReferenceBoundaryPattern.test(previousCharacter)) {
    return null
  }

  return {
    queryFrom: line.from + matchStart + docReferencePrefix.length,
    queryTo: cursor
  }
}

function buildDocumentCompletionOptions(
  documentCompletions: DocumentCompletion[],
  query: string,
) {
  const normalizedQuery = normalizeDocumentCompletionQuery(query)
  const queryTokens = normalizedQuery === '' ? [] : normalizedQuery.split(' ')

  return documentCompletions
    .filter((document) => matchesDocumentCompletion(document, queryTokens))
    .map((document) => ({
      apply: document.id,
      detail: document.path,
      label: document.title,
      type: 'text' as const
    }))
}

function matchesDocumentCompletion(
  document: DocumentCompletion,
  queryTokens: string[],
): boolean {
  if (queryTokens.length === 0) {
    return true
  }

  const haystacks = [
    document.id,
    document.path,
    document.title
  ].map((value) => value.toLocaleLowerCase())

  return queryTokens.every((token) => haystacks.some((haystack) => haystack.includes(token)))
}

function normalizeDocumentCompletionQuery(query: string): string {
  return query
    .trim()
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
}
