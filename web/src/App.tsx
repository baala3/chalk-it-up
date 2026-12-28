import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { AskAbout } from './AskAbout'
import { BoardView, PenAloft } from './board/BoardView'
import { Engine, type Target } from './board/engine'
import { boardPdf } from './board/pdf'
import { Formulas } from './Formulas'
import { Icon, IconButton, Status } from './Icon'
import { Lesson } from './lesson'
import { ProgressBar } from './ProgressBar'
import { shorten } from './shorten'
import { type MenuItem, Tutor } from './tutor'
import { SpeakerVoice } from './voice'
import { Working } from './Working'

/** A tab left in the background should not jump ahead when it comes back. */
const LONGEST_FRAME = 0.1

/** Characters of a lesson's name in the menu, which opens as wide as its longest one. */
const LONGEST_NAME = 28

/** How many times faster a lesson can go. */
const SPEEDS = [1, 1.25, 1.5, 2, 3, 5]

/** The server turns away anything longer. */
const MAX_QUESTION = 500

function save(file: Blob, name: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = name
  link.click()
  // The browser needs the address until it has read the file
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

/** "How does DNS work?" becomes "how-does-dns-work.pdf". */
const fileName = (topic: string) =>
  `${topic.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join('-').slice(0, 80) || 'chalk-it-up'}.pdf`

function LessonList({ name, lessons }: { name: string; lessons: MenuItem[] }) {
  if (lessons.length === 0) return null
  return (
    <optgroup label={name}>
      {lessons.map(({ id, question }) => (
        <option key={id} value={id} title={question}>
          {shorten(question, LONGEST_NAME)}
        </option>
      ))}
    </optgroup>
  )
}

export default function App() {
  const [{ engine, lesson, tutor }] = useState(() => {
    const engine = new Engine()
    const lesson = new Lesson(engine, new SpeakerVoice())
    const speed = Number(localStorage.getItem('speed'))
    if (SPEEDS.includes(speed)) lesson.setSpeed(speed)
    return { engine, lesson, tutor: new Tutor(lesson) }
  })
  const [frame, setFrame] = useState(0)
  /** What the student is asking about, and whether that paused the lesson. */
  const [asking, setAsking] = useState<{ target: Target; paused: boolean } | null>(null)
  const last = useRef<number | null>(null)

  // The board has just been measured: draw it to fit before anything is shown
  // oxlint-disable-next-line react/set-state-in-effect
  useLayoutEffect(() => setFrame(1), [])

  useEffect(() => {
    const stillness = matchMedia('(prefers-reduced-motion: reduce)')
    let request = requestAnimationFrame(function step(now) {
      const dt = last.current === null ? 0 : (now - last.current) / 1000
      last.current = now
      engine.calm = stillness.matches
      engine.waiting = lesson.state === 'thinking' && tutor.heard
      lesson.tick(Math.min(dt, LONGEST_FRAME))
      setFrame((n) => n + 1)
      request = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(request)
  }, [engine, lesson, tutor])

  useEffect(() => {
    tutor.connect()
    return () => tutor.disconnect()
  }, [tutor])

  const { state } = lesson
  const drawn = engine.drawings.size > 0
  const hint = 'Click any part of the drawing to ask about it.'
  const resting = state === 'idle' || state === 'thinking'
  const notice = !tutor.connected && !tutor.notice
    ? 'The board has lost its connection. Ask your agent for a lesson to start it again.'
    : tutor.notice || (state === 'idle' && drawn ? `${lesson.finished ? "That's all! " : ''}${hint}` : '')

  const pick = (target: Target) => {
    // One question at a time
    if (tutor.asked) return
    setAsking({ target, paused: asking?.paused || state === 'teaching' || state === 'thinking' })
    lesson.pause()
  }
  const closeQuestion = () => {
    if (asking?.paused) {
      lesson.resume()
      // A small window may have scrolled to show the question box
      engine.follow()
    }
    setAsking(null)
  }
  return (
    <main>
      <header>
        <Status state={state} />
        <h1 title={tutor.topic}><Formulas>{tutor.topic || 'Chalk it up'}</Formulas></h1>
        <label title="Lessons">
          <Icon name="book" />
          <select
            aria-label="Lessons"
            value={tutor.chosen}
            disabled={!tutor.connected}
            onChange={(event) => {
              setAsking(null)
              tutor.teach(event.target.value)
            }}
          >
            <option value="" disabled hidden>
              Choose a lesson
            </option>
            <LessonList name="Your lessons" lessons={tutor.lessons.filter(({ saved }) => saved)} />
            <LessonList name="Examples" lessons={tutor.lessons.filter(({ saved }) => !saved)} />
          </select>
        </label>
        <div className="controls">
          <IconButton
            icon={state === 'paused' ? 'play' : 'pause'}
            name={state === 'paused' ? 'Carry on' : 'Pause'}
            disabled={state === 'idle' || state === 'ready'}
            onClick={() => {
              setAsking(null)
              if (state === 'paused') lesson.resume()
              else lesson.pause()
            }}
          />
          <IconButton
            icon="restart"
            name="Restart"
            disabled={!lesson.canRestart}
            onClick={() => {
              setAsking(null)
              lesson.restart()
            }}
          />
          <select
            className="speed"
            aria-label="Speed"
            title="Speed"
            value={lesson.speed}
            onChange={(event) => {
              lesson.setSpeed(Number(event.target.value))
              localStorage.setItem('speed', event.target.value)
            }}
          >
            {SPEEDS.map((speed) => (
              <option key={speed} value={speed}>
                {speed}x
              </option>
            ))}
          </select>
          <IconButton
            icon="clear"
            name="Clear board"
            onClick={() => {
              setAsking(null)
              tutor.stop()
            }}
          />
          <IconButton
            icon="download"
            name="Download PDF"
            disabled={!drawn}
            onClick={async () => save(await boardPdf(engine.diagrams, tutor.topic), fileName(tutor.topic))}
          />
        </div>
      </header>
      <div className="stage">
        <BoardView engine={engine} frame={frame} label="Whiteboard" picked={asking?.target ?? null} onPick={pick}>
          {(style) =>
            asking && (
              <AskAbout
                key={asking.target.uid}
                target={asking.target}
                stops={state !== 'idle'}
                canAsk={tutor.connected}
                maxLength={MAX_QUESTION}
                style={style}
                onAsk={(question) => {
                  setAsking(null)
                  tutor.explain(asking.target, question)
                }}
                onCancel={closeQuestion}
              />
            )
          }
        </BoardView>
        {state === 'ready' && (
          <div className="welcome">
            <h2>{tutor.topic}</h2>
            <button className="primary" autoFocus onClick={() => lesson.begin()}>
              Start the lesson
            </button>
          </div>
        )}
        {state === 'idle' && !drawn && (
          <div className="welcome">
            <h2>What would you like to understand?</h2>
            <p>Ask your agent, for example:</p>
            <code>/chalk-it-up How does Kafka work?</code>
            <code>/chalk-it-up How does login work in this project?</code>
          </div>
        )}
        {engine.bubble > 0 && (
          <Working engine={engine}>{tutor.answering ? 'Thinking about your question' : 'Getting your lesson ready'}</Working>
        )}
        <PenAloft engine={engine} />
        {state === 'paused' && drawn && !asking && <p className="hint">{hint}</p>}
        {!engine.following && state !== 'idle' && !asking && (
          <button className="follow" onClick={() => engine.follow()}>
            Back to the pen
          </button>
        )}
      </div>
      <ProgressBar
        parts={lesson.parts}
        onJump={(index) => {
          setAsking(null)
          void lesson.jump(index)
        }}
      />
      <div className="caption">
        {/* Screen readers get each step whole, not word by word */}
        <p className="unseen" aria-live="polite">
          {(!resting && lesson.saying) || notice}
        </p>
        <p aria-hidden="true">
          {!resting && lesson.saying
            ? lesson.caption.map(({ word, said }, i) => (
                <span key={i} className={said ? 'said' : undefined}>
                  {word}{' '}
                </span>
              ))
            : notice}
        </p>
      </div>
    </main>
  )
}
