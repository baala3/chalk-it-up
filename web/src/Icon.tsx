import type { ReactNode } from 'react'

import type { LessonState } from './lesson'

const DRAWN = {
  restart: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </>
  ),
  clear: (
    <>
      <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
      <path d="M22 21H7" />
      <path d="m5 11 9 9" />
    </>
  ),
  download: (
    <>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M4 20h16" />
    </>
  ),
  pause: (
    <g className="solid">
      <rect x="6" y="5" width="4" height="14" rx="1.2" />
      <rect x="14" y="5" width="4" height="14" rx="1.2" />
    </g>
  ),
  play: (
    <path
      className="solid"
      d="M7.5 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8a.8.8 0 0 0-1.2.7z"
    />
  ),
  pencil: (
    <>
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
      <path d="M13 20h8" />
    </>
  ),
  book: (
    <>
      <path d="M12 7v13" />
      <path d="M12 7a4 4 0 0 0-4-3H3v13h6a3 3 0 0 1 3 3 3 3 0 0 1 3-3h6V4h-5a4 4 0 0 0-4 3z" />
    </>
  ),
  tick: <path d="m5 12.5 4.5 4.5L19 7.5" />,
}

export function Icon({ name }: { name: keyof typeof DRAWN }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      {DRAWN[name]}
    </svg>
  )
}

interface ButtonProps {
  icon: keyof typeof DRAWN
  /** Shown on hover, and read out. */
  name: string
  disabled?: boolean
  onClick: () => void
}

export function IconButton({ icon, name, disabled, onClick }: ButtonProps) {
  return (
    <button className="icon-button" data-name={name} aria-label={name} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
    </button>
  )
}

const STATUS: Record<LessonState, { name: string; sign: ReactNode }> = {
  idle: { name: 'Idle', sign: <Icon name="pencil" /> },
  ready: { name: 'Ready', sign: <Icon name="tick" /> },
  thinking: {
    name: 'Thinking',
    sign: (
      <span className="dots">
        <i />
        <i />
        <i />
      </span>
    ),
  },
  teaching: {
    name: 'Teaching',
    sign: (
      <span className="bars">
        <i />
        <i />
        <i />
        <i />
      </span>
    ),
  },
  paused: { name: 'Paused', sign: <Icon name="pause" /> },
}

export function Status({ state }: { state: LessonState }) {
  const { name, sign } = STATUS[state]
  return (
    <span className={`status ${state}`} role="img" aria-label={name} title={name}>
      {sign}
    </span>
  )
}
