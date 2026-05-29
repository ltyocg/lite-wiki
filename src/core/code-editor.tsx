import useColorScheme from '$:/core/ui/hooks/useColorScheme.ts'
import {autoCloseTags, html} from '@codemirror/lang-html'
import {markdown} from '@codemirror/lang-markdown'
import {EditorState} from '@codemirror/state'
import {oneDark} from '@codemirror/theme-one-dark'
import {EditorView, placeholder as cmPlaceholder} from '@codemirror/view'
import {basicSetup} from 'codemirror'
import {type CSSProperties, useEffect, useRef} from 'react'

const codeEditorShellClassName = 'lw-code-editor'

export function CodeEditor({ariaLabel, contentType, minHeight, onChange, placeholder, value}: {
  ariaLabel: string
  contentType: 'text/html' | 'text/jsx' | 'text/markdown' | 'text/mdx' | 'text/plain'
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
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || applyingExternalValueRef.current) return
          onChangeRef.current(update.state.doc.toString())
        }),
        EditorView.contentAttributes.of({'aria-label': ariaLabel}),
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
  }, [ariaLabel, colorScheme, contentType, placeholder])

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

function createLanguageExtension(contentType: 'text/html' | 'text/jsx' | 'text/markdown' | 'text/mdx' | 'text/plain') {
  if (contentType === 'text/html') {
    return [html({autoCloseTags: true}), autoCloseTags]
  }

  if (contentType === 'text/markdown' || contentType === 'text/mdx') {
    return [markdown(), autoCloseTags]
  }

  return []
}
