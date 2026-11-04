import clsx from 'clsx'
import { useLayoutEffect, useRef } from 'react'
import classes from './CodeEditor.module.css'

export function CodeEditor({
                             ariaLabel,
                             minHeight,
                             onChange,
                             placeholder,
                             readOnly,
                             value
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
    <div className={classes.root}>
      <textarea
        ref={textareaRef}
        aria-label={ariaLabel}
        className={clsx(classes.textarea, readOnly && classes.isReadOnly)}
        readOnly={readOnly}
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          if (readOnly) return
          onChange(event.target.value)
        }}
        style={{ minHeight: minHeight ?? '360px' }}
      />
    </div>
  )
}
