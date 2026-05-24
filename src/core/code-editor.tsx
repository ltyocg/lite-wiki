import {autoCloseTags, html} from '@codemirror/lang-html'
import {markdown} from '@codemirror/lang-markdown'
import {EditorState} from '@codemirror/state'
import {oneDark} from '@codemirror/theme-one-dark'
import {EditorView, placeholder as cmPlaceholder} from '@codemirror/view'
import {basicSetup} from 'codemirror'
import {type CSSProperties, useEffect, useRef} from 'react'

const codeEditorShellClassName = [
  'min-h-0 overflow-hidden rounded-[1.25rem] border border-slate-200/70 bg-white/80',
  'dark:border-slate-700/60 dark:bg-slate-950/70',
  '[&_.cm-editor]:h-full [&_.cm-editor]:min-h-[var(--editor-min-height)] [&_.cm-editor]:bg-transparent',
  '[&_.cm-editor]:text-[15px] [&_.cm-editor]:text-slate-900 dark:[&_.cm-editor]:text-slate-100',
  '[&_.cm-scroller]:font-mono',
  '[&_.cm-gutters]:border-r [&_.cm-gutters]:border-slate-200/70 [&_.cm-gutters]:bg-slate-50/80 [&_.cm-gutters]:text-slate-400',
  'dark:[&_.cm-gutters]:border-slate-800 dark:[&_.cm-gutters]:bg-slate-950/70 dark:[&_.cm-gutters]:text-slate-500',
  '[&_.cm-activeLine]:bg-sky-100/60 [&_.cm-activeLineGutter]:bg-sky-100/60',
  'dark:[&_.cm-activeLine]:bg-sky-500/10 dark:[&_.cm-activeLineGutter]:bg-sky-500/10',
  '[&_.cm-selectionBackground]:bg-sky-500/18 [&_.cm-content_::selection]:bg-sky-500/18',
  '[&_.cm-tooltip]:rounded-xl [&_.cm-tooltip]:border [&_.cm-tooltip]:border-slate-200/80 [&_.cm-tooltip]:bg-white/95 [&_.cm-tooltip]:text-slate-900 [&_.cm-tooltip]:shadow-2xl',
  'dark:[&_.cm-tooltip]:border-slate-700 dark:[&_.cm-tooltip]:bg-slate-900/95 dark:[&_.cm-tooltip]:text-slate-100',
  '[&_.cm-placeholder]:text-slate-400 dark:[&_.cm-placeholder]:text-slate-500',
  'max-[1100px]:[&_.cm-editor]:min-h-[420px]',
].join(' ')

export function CodeEditor({ariaLabel, contentType, minHeight, onChange, placeholder, resolvedTheme, value}: {
  ariaLabel: string
  contentType: 'text/html' | 'text/jsx' | 'text/markdown' | 'text/mdx' | 'text/plain'
  minHeight?: string
  onChange: (value: string) => void
  placeholder?: string
  resolvedTheme: 'light' | 'dark'
  value: string
}) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const applyingExternalValueRef = useRef(false)
  const valueRef = useRef(value)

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
        ...(resolvedTheme === 'dark' ? [oneDark] : []),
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
  }, [ariaLabel, contentType, placeholder, resolvedTheme])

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
