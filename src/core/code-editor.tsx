import {autoCloseTags, html} from '@codemirror/lang-html'
import {markdown} from '@codemirror/lang-markdown'
import {defaultHighlightStyle, syntaxHighlighting} from '@codemirror/language'
import {EditorState} from '@codemirror/state'
import {EditorView, placeholder as cmPlaceholder} from '@codemirror/view'
import {basicSetup} from 'codemirror'
import type {CSSProperties} from 'react'
import {useEffect, useRef} from 'react'

export function CodeEditor({
  ariaLabel,
  contentType,
  minHeight,
  onChange,
  placeholder,
  value,
}: {
  ariaLabel: string
  contentType: 'text/html' | 'text/markdown' | 'text/mdx' | 'text/plain'
  minHeight?: string
  onChange: (value: string) => void
  placeholder?: string
  value: string
}) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)

  onChangeRef.current = onChange

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const state = EditorState.create({
      doc: value,
      extensions: [
        basicSetup,
        syntaxHighlighting(defaultHighlightStyle, {fallback: true}),
        EditorView.lineWrapping,
        EditorView.theme({
          '&': {
            minHeight: 'var(--editor-min-height, 360px)',
            color: '#37352f',
            backgroundColor: '#ffffff',
            fontFamily: '"SFMono-Regular", "JetBrains Mono", "Cascadia Code", "Menlo", monospace',
            fontSize: '14px',
          },
          '.cm-scroller': {
            overflow: 'auto',
            fontFamily: 'inherit',
          },
          '.cm-content': {
            padding: '16px 0 18px',
            caretColor: '#2f76d2',
          },
          '.cm-line': {
            padding: '0 16px',
          },
          '.cm-gutters': {
            borderRight: '1px solid #ece8e3',
            backgroundColor: '#faf9f7',
            color: '#9b9994',
          },
          '.cm-activeLineGutter': {
            backgroundColor: '#f1efeb',
            color: '#37352f',
          },
          '.cm-activeLine': {
            backgroundColor: 'rgb(47 118 210 / 0.05)',
          },
          '.cm-selectionBackground, ::selection': {
            backgroundColor: 'rgb(47 118 210 / 0.16) !important',
          },
          '.cm-cursor': {
            borderLeftColor: '#2f76d2',
          },
          '.cm-placeholder': {
            color: '#9b9994',
            fontStyle: 'italic',
          },
          '.cm-focused': {
            outline: 'none',
          },
          '.cm-panels': {
            borderBottom: '1px solid #ece8e3',
            backgroundColor: '#faf9f7',
          },
          '.cm-tooltip': {
            border: '1px solid #e5e2dc',
            borderRadius: '10px',
            boxShadow: '0 12px 32px rgb(15 23 42 / 0.12)',
          },
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          onChangeRef.current(update.state.doc.toString())
        }),
        EditorView.contentAttributes.of({
          'aria-label': ariaLabel,
        }),
        createLanguageExtension(contentType),
        ...(placeholder ? [cmPlaceholder(placeholder)] : []),
      ],
    })

    const view = new EditorView({
      parent: host,
      state,
    })

    editorRef.current = view

    return () => {
      editorRef.current = null
      view.destroy()
    }
  }, [ariaLabel, contentType, placeholder])

  useEffect(() => {
    const view = editorRef.current
    if (!view) return
    const currentValue = view.state.doc.toString()
    if (currentValue === value) return

    view.dispatch({
      changes: {
        from: 0,
        to: currentValue.length,
        insert: value,
      },
    })
  }, [value])

  return (
    <div
      ref={hostRef}
      className="code-editor-shell"
      style={{'--editor-min-height': minHeight ?? '360px'} as CSSProperties}
    />
  )
}

function createLanguageExtension(contentType: 'text/html' | 'text/markdown' | 'text/mdx' | 'text/plain') {
  if (contentType === 'text/html') {
    return [html({autoCloseTags: true}), autoCloseTags]
  }

  if (contentType === 'text/markdown' || contentType === 'text/mdx') {
    return [markdown(), autoCloseTags]
  }

  return []
}
