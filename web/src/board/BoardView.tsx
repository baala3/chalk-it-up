import { type CSSProperties, memo, type ReactNode, useLayoutEffect, useRef } from 'react'

import { Pencil } from '../Pencil'
import type { Drawing, Engine, Target } from './engine'
import { ease } from './geometry'
import { inkPath } from './ink'
import type { Part } from './shapes'

interface Props {
  engine: Engine
  /** Redraws whenever this changes; the engine itself is mutable. */
  frame: number
  label: string
  /** What the student is asking about. */
  picked: Target | null
  onPick: (target: Target) => void
  /** Shown beside what is picked, at the place given by `style`. */
  children: (style: CSSProperties) => ReactNode
}

/** Pixels that a question box needs above or below its target. */
const ROOM = 235

/** Beside a target: below it, or above it if only there is room. */
function beside({ rect }: Target, { camera, sheet, scale }: Engine): CSSProperties {
  const percent = (part: number, whole: number) => `${(100 * part) / whole}%`
  const left = { '--left': percent(rect.x - sheet.x, sheet.width) } as CSSProperties
  const above = (rect.y - camera.y) * scale
  const below = (camera.y + camera.height - rect.y - rect.height) * scale
  return below >= ROOM || above < ROOM
    ? { ...left, top: percent(rect.y + rect.height - sheet.y, sheet.height) }
    : { ...left, bottom: percent(sheet.y + sheet.height - rect.y, sheet.height) }
}

export function BoardView({ engine, label, picked, onPick, children }: Props) {
  const board = useRef<HTMLDivElement>(null)
  /** How far down the board was when last left alone. Anywhere else, the student scrolled it. */
  const scrolled = useRef(0)
  const zoom = useRef(0)
  const { camera, sheet } = engine

  // Before anything is shown, so that the first picture already fits the window
  useLayoutEffect(() => {
    const { current } = board
    if (!current) return
    const fit = () => engine.resize(current.clientWidth, current.clientHeight)
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(current)
    return () => observer.disconnect()
  }, [engine])

  useLayoutEffect(() => {
    const { current } = board
    if (!current) return
    const scale = current.clientWidth / camera.width
    const top = (camera.y - sheet.y) * scale
    // Setting it would cut short a scroll of the student's that is still gliding
    const ours = engine.following || scale !== zoom.current
    if (ours && Math.abs(current.scrollTop - top) > 0.5) current.scrollTop = top
    zoom.current = scale
    scrolled.current = current.scrollTop
  })

  return (
    <div
      ref={board}
      className="board"
      // Lets the arrow keys scroll it
      tabIndex={0}
      role="region"
      aria-label={label}
      onScroll={({ currentTarget: { scrollTop, clientWidth } }) => {
        if (Math.abs(scrollTop - scrolled.current) <= 0.5) return
        engine.scrollTo(engine.sheet.y + (scrollTop * engine.camera.width) / clientWidth)
      }}
    >
      <div className="sheet">
        <svg
        viewBox={`${sheet.x} ${sheet.y} ${sheet.width} ${sheet.height}`}
        style={{ aspectRatio: `${sheet.width} / ${sheet.height}` }}
        role="group"
        aria-label="Drawing"
      >
        {engine.dividers.map((y) => (
          <line key={y} className="divider" x1={sheet.x + 30} x2={sheet.x + sheet.width - 30} y1={y} y2={y} />
        ))}
        {[...engine.drawings.values()].map((drawing) => (
          <DrawingView key={drawing.uid} drawing={drawing} />
        ))}
        {engine.targets.map((target) => (
          <rect
            key={target.uid}
            className={target.uid === picked?.uid ? 'target picked' : 'target'}
            x={target.rect.x - 6}
            y={target.rect.y - 6}
            width={target.rect.width + 12}
            height={target.rect.height + 12}
            rx={8}
            role="button"
            tabIndex={0}
            aria-label={`Ask about ${target.name}`}
            onClick={() => onPick(target)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              onPick(target)
            }}
          />
        ))}
        <g className="seal" aria-hidden="true">
          {engine.seal?.drawings.map((drawing) => <DrawingView key={drawing.uid} drawing={drawing} />)}
        </g>
        {engine.aloft === 0 && <Pen engine={engine} x={engine.pen[0]} y={engine.pen[1]} size={1} />}
      </svg>
      {picked && children(beside(picked, engine))}
      </div>
    </div>
  )
}

function DrawingView({ drawing }: { drawing: Drawing }) {
  const parts = []
  let left = drawing.inked
  for (const [i, part] of drawing.parts.entries()) {
    const length = part.strokes.reduce((sum, stroke) => sum + stroke.length, 0)
    parts.push(
      <g key={i} transform={`translate(${part.x} ${part.y})`}>
        <Strokes strokes={part.strokes} inked={left >= length - 1e-6 ? Infinity : Math.max(0, left)} />
      </g>,
    )
    left -= length
  }
  return (
    <g fill={drawing.colour} opacity={drawing.opacity}>
      {parts}
    </g>
  )
}

const Strokes = memo(function Strokes({ strokes, inked }: { strokes: Part['strokes']; inked: number }) {
  let before = 0
  let d = ''
  for (const stroke of strokes) {
    if (inked <= before) break
    d += inkPath(stroke, inked - before)
    before += stroke.length
  }
  return d ? <path d={d} /> : null
})

/** How the pen leans, in degrees, and half its length. */
const LEAN = 38
const HALF = 46

/** The pen while it is at the bubble or on its way: over the bubble, and not part of what scrolls. */
export function PenAloft({ engine }: { engine: Engine }) {
  if (engine.aloft === 0) return null
  const { camera, scale, pen } = engine
  return (
    <svg className="aloft" aria-hidden="true">
      <Pen engine={engine} x={(pen[0] - camera.x) * scale} y={(pen[1] - camera.y) * scale} size={engine.penSize} />
    </svg>
  )
}

/** One end is at `x`, `y`: the tip, or the other one once the pen is turned over about its middle. */
function Pen({ engine, x, y, size }: { engine: Engine; x: number; y: number; size: number }) {
  const lean = (LEAN * Math.PI) / 180
  const middle = `${x + size * HALF * Math.sin(lean)} ${y - size * HALF * Math.cos(lean)}`
  return (
    <g
      className="pen"
      transform={`translate(${middle}) scale(${size}) rotate(${LEAN + 180 * ease(engine.penTurn)}) translate(0 ${HALF})`}
      aria-hidden="true"
    >
      <Pencil colour={engine.penColour} />
    </g>
  )
}
