import clsx from 'clsx'
import type { ButtonHTMLAttributes } from 'react'
import classes from './Button.module.css'

type ButtonVariant = 'primary' | 'ghost' | 'ghostDanger'

export default function Button({
                                 className,
                                 type,
                                 variant = 'ghost',
                                 ...props
                               }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button className={clsx(classes.root, classes[variant], className)} type={type ?? 'button'} {...props} />
}
