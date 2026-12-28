import { type CSSProperties, useEffect, useRef, useState } from 'react'

import type { Target } from './board/engine'
import { Formulas } from './Formulas'

interface Props {
  target: Target
  /** Whether asking cuts a lesson short. */
  stops: boolean
  canAsk: boolean
  maxLength: number
  style: CSSProperties
  onAsk: (question: string) => void
  onCancel: () => void
}

/** A question about one part of the drawing, asked beside it. */
export function AskAbout({ target, stops, canAsk, maxLength, style, onAsk, onCancel }: Props) {
  const [question, setQuestion] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus({ preventScroll: true })
    // Moves the board only if the box does not fit on it
    input.current?.form?.scrollIntoView({ block: 'nearest' })
  }, [])

  return (
    <form
      className="ask-about"
      style={style}
      aria-label={`Ask about ${target.name}`}
      onSubmit={(event) => {
        event.preventDefault()
        onAsk(question.trim())
      }}
      onKeyDown={(event) => event.key === 'Escape' && onCancel()}
    >
      <strong>
        <Formulas>{target.name}</Formulas>
      </strong>
      <input
        aria-label="What do you want to know?"
        placeholder="What do you want to know?"
        maxLength={maxLength}
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        ref={input}
      />
      <p className={stops ? 'warning' : undefined}>
        {stops
          ? 'This lesson will stop here. The answer starts a new diagram below it, and will be saved as a new lesson.'
          : 'The answer starts a new diagram below, and will be saved as a new lesson.'}
      </p>
      <div>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="primary" disabled={!canAsk}>
          {question.trim() ? 'Ask' : 'Explain more'}
        </button>
      </div>
    </form>
  )
}
