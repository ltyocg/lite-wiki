import {autoCloseTags, html} from '@codemirror/lang-html'
import {markdown} from '@codemirror/lang-markdown'
import {EditorState} from '@codemirror/state'
import {oneDark} from '@codemirror/theme-one-dark'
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
                             resolvedTheme,
                             value
                           }: {
  ariaLabel: string
  contentType: 'text/html' | 'text/markdown' | 'text/mdx' | 'text/plain'
  minHeight?: string
  onChange: (value: string) => void
  placeholder?: string
  resolvedTheme: 'light' | 'dark'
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
        EditorView.lineWrapping,
        ...(resolvedTheme === 'dark' ? [oneDark] : []),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          onChangeRef.current(update.state.doc.toString())
        }),
        EditorView.contentAttributes.of({
          'aria-label': ariaLabel
        }),
        createLanguageExtension(contentType),
        ...(placeholder ? [cmPlaceholder(placeholder)] : [])
      ]
    })

    const view = new EditorView({parent: host, state})
    editorRef.current = view

    return () => {
      editorRef.current = null
      view.destroy()
    }
  }, [ariaLabel, contentType, placeholder, resolvedTheme])

  useEffect(() => {
    const view = editorRef.current
    if (!view) return
    const currentValue = view.state.doc.toString()
    if (currentValue === value) return

    view.dispatch({
      changes: {
        from: 0,
        to: currentValue.length,
        insert: value
      }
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
