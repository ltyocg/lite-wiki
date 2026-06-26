import {useId} from 'react'

export default function LiteWikiLogo({ className, title }: { className?: string; title?: string }) {
  const backgroundGradientId = useId()
  const linkGradientId = useId()
  const isDecorative = title === undefined
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      width="36"
      height="36"
      fill="none"
      role={isDecorative ? undefined : 'img'}
      aria-hidden={isDecorative ? true : undefined}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient
          id={backgroundGradientId}
          x1="10"
          y1="8"
          x2="54"
          y2="56"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#3B82F6" />
          <stop offset="0.54" stopColor="#2563EB" />
          <stop offset="1" stopColor="#0F8B8D" />
        </linearGradient>
        <linearGradient
          id={linkGradientId}
          x1="22"
          y1="34"
          x2="42"
          y2="47"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#2563EB" />
          <stop offset="1" stopColor="#0F8B8D" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="56" height="56" rx="16" fill={`url(#${backgroundGradientId})`} />
      <path
        d="M22 16.5H38.5L47.5 25.5V45C47.5 48.0376 45.0376 50.5 42 50.5H22C18.9624 50.5 16.5 48.0376 16.5 45V22C16.5 18.9624 18.9624 16.5 22 16.5Z"
        fill="#F8FBFF"
      />
      <path
        d="M38.5 16.5V23.5C38.5 25.7091 40.2909 27.5 42.5 27.5H47.5L38.5 16.5Z"
        fill="#C9DAFF"
      />
      <path d="M24 29.5H34.5" stroke="#A7C5FF" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M24 34.5H31.5" stroke="#D4E1FF" strokeWidth="2.5" strokeLinecap="round" />
      <path
        d="M24 41C27.4 37.6 33.1 35.8 39 36.2M24 41C27 43 30 45.1 34 46M39 36.2C37.4 39.4 35.7 42.6 34 46"
        stroke={`url(#${linkGradientId})`}
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="24" cy="41" r="3.2" fill="#FFFFFF" stroke="#2563EB" strokeWidth="2.2" />
      <circle cx="39" cy="36.2" r="3.2" fill="#FFFFFF" stroke="#2563EB" strokeWidth="2.2" />
      <circle cx="34" cy="46" r="3.2" fill="#FFFFFF" stroke="#0F8B8D" strokeWidth="2.2" />
    </svg>
  )
}
