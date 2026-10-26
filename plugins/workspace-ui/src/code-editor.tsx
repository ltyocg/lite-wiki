import { type CSSProperties, useLayoutEffect, useRef } from 'react'

const editorRootStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
}

const editorTextAreaStyle: CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '1rem',
  border: '1px solid var(--lw-border)',
  borderRadius: 'var(--lw-radius-soft)',
  background: 'var(--lw-bg)',
  color: 'var(--lw-text)',
  boxSizing: 'border-box',
  font: 'inherit',
  fontFamily: 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", Menlo, monospace',
  fontSize: '0.9375rem',
  lineHeight: '1.65',
  resize: 'none',
  overflowX: 'auto',
  overflowY: 'hidden',
  outline: 'none',
  tabSize: 2,
  whiteSpace: 'pre',
}

export function CodeEditor({
  ariaLabel,
  minHeight,
  onChange,
  placeholder,
  readOnly,
  value,
}: {
  ariaLabel: string
  minHeight?: string
  onChange: (value: string) => void
  placeholder?: string
  readOnly?: boolean
  value: string
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.attributeStyleMap.set('height', CSS.px(0))
    textarea.attributeStyleMap.set('height', CSS.px(textarea.scrollHeight))
  }, [value])

  return (
    <div style={editorRootStyle}>
      <textarea
        ref={textareaRef}
        aria-label={ariaLabel}
        readOnly={readOnly}
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          if (readOnly) return
          onChange(event.target.value)
        }}
        style={{
          ...editorTextAreaStyle,
          background: readOnly ? 'var(--lw-bg-muted)' : editorTextAreaStyle.background,
          minHeight: minHeight ?? '360px',
        }}
      />
    </div>
  )
}
