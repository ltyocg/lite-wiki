import clsx from 'clsx'
import type {ButtonHTMLAttributes} from 'react'
import classes from './Button.module.css'

export default function Button({className, type, ...props}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={clsx(classes.root, className)}
      type={type ?? 'button'}
      {...props}
    />
  )
}