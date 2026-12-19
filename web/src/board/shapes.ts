/** Turns a placed element into the strokes that draw it. */

import { inflate, type Point, type Rect } from './geometry'
import { dashed, makeStroke, rough, roughOptions, roughStrokes, seededRandom, type Stroke } from './ink'
import { CYLINDER_CAP, type Placed, STACK_OFFSET, textOf } from './layout'
import type { BoardElement } from './model'
import type { BoxKind } from './script'

/** Strokes that share an origin. Moving an element only moves the origin. */
export interface Part {
  x: number
  y: number
  strokes: Stroke[]
  /** Handwriting, which the pen takes more slowly than lines. */
  written?: boolean
  /** Board units a second, where the usual pace does not suit. */
  speed?: number
}

export function colourOf(element: BoardElement): string {
  if (element.type === 'box') return KIND_COLOUR[element.kind]
  return { title: '#1e2a4a', arrow: '#334155', note: '#1d64c8', group: '#64748b', highlight: '#dc2f3c', underline: '#dc2f3c' }[
    element.type
  ]
}

const KIND_COLOUR: Record<BoxKind, string> = {
  service: '#1e2a4a',
  client: '#1e2a4a',
  db: '#0f7a55',
  cache: '#c2570c',
  queue: '#7340c4',
  external: '#64748b',
}

function boxOutline(kind: BoxKind, { width: w, height: h }: Rect, seed: number): Stroke[] {
  const options = roughOptions(seed)
  if (kind === 'db') {
    const cap = CYLINDER_CAP
    return [
      ...roughStrokes(rough.ellipse(w / 2, cap, w, cap * 2, options)),
      ...roughStrokes(rough.line(0, cap, 0, h - cap, options)),
      ...roughStrokes(rough.arc(w / 2, h - cap, w, cap * 2, 0, Math.PI, false, options)).map(reversed),
      ...roughStrokes(rough.line(w, h - cap, w, cap, options)),
    ]
  }
  if (kind === 'queue') {
    const s = STACK_OFFSET
    const front = rough.rectangle(0, 2 * s, w - 2 * s, h - 2 * s, options)
    const sheet = (n: number) =>
      rough.linearPath(
        [
          [n * s, (3 - n) * s],
          [n * s, (2 - n) * s],
          [w - (2 - n) * s, (2 - n) * s],
          [w - (2 - n) * s, h - n * s],
          [w - (3 - n) * s, h - n * s],
        ],
        { ...options, roughness: 0.7 },
      )
    return [front, sheet(1), sheet(2)].flatMap((shape) => roughStrokes(shape))
  }
  const outline = roughStrokes(rough.rectangle(0, 0, w, h, options))
  return kind === 'external' ? outline.flatMap((stroke) => dashed(stroke)) : outline
}

const reversed = (stroke: Stroke): Stroke => ({ ...stroke, points: stroke.points.toReversed() })

/** A loop drawn round a rectangle: squarer than an ellipse, so it stays off the neighbours. */
function loop({ x, y, width, height }: Rect, seed: number): Stroke {
  const random = seededRandom(seed)
  const [a, b] = [random() * 6, random() * 6]
  const points: Point[] = []
  const from = -2.2
  const turns = 2 * Math.PI + 0.45
  for (let i = 0; i <= 72; i++) {
    const t = from + (turns * i) / 72
    const drift = 1 + 0.018 * Math.sin(t * 2 + a) + 0.012 * Math.sin(t * 3 + b) + (0.035 * i) / 72
    const squash = (v: number) => Math.sign(v) * Math.abs(v) ** 0.55
    points.push([
      x + width / 2 + (width / 2) * squash(Math.cos(t)) * drift,
      y + height / 2 + (height / 2) * squash(Math.sin(t)) * drift,
    ])
  }
  return makeStroke(points, 4)
}

const HEAD = 15

function arrowLine(route: Point[], isDashed: boolean, seed: number): Stroke[] {
  const line = roughStrokes(
    rough.linearPath(route, { ...roughOptions(seed), roughness: 0.7, preserveVertices: true }),
  )
  const tip = route[route.length - 1]
  const back = route[route.length - 2]
  const angle = Math.atan2(tip[1] - back[1], tip[0] - back[0])
  const barb = (turn: number): Point => [
    tip[0] - HEAD * Math.cos(angle + turn),
    tip[1] - HEAD * Math.sin(angle + turn),
  ]
  return [...(isDashed ? line.flatMap((s) => dashed(s)) : line), makeStroke([barb(0.45), tip, barb(-0.45)])]
}

/** An element's parts in drawing order. */
export function partsOf(element: BoardElement, placed: Placed): Part[] {
  const { rect, text } = placed
  const seed = element.uid
  const writing = text ? [{ x: text.x, y: text.y, strokes: textOf(element)?.strokes ?? [], written: true }] : []
  switch (element.type) {
    case 'box':
      // The name first: it has to start as the voice says it
      return [...writing, { x: rect.x, y: rect.y, strokes: boxOutlineOf(element, rect) }]
    case 'title': {
      const y = rect.height + 14
      const line = rough.line(0, y, rect.width, y, roughOptions(seed))
      return [...writing, { x: rect.x, y: rect.y, strokes: roughStrokes(line, 4) }]
    }
    case 'note':
      return writing
    case 'arrow':
      return [{ x: 0, y: 0, strokes: arrowLine(placed.route!, element.dashed, seed) }, ...writing]
    case 'group': {
      const outline = rough.rectangle(0, 0, rect.width, rect.height, roughOptions(seed))
      const strokes = roughStrokes(outline).flatMap((s) => dashed(s, 16, 12))
      return [...writing, { x: rect.x, y: rect.y, strokes }]
    }
    case 'highlight': {
      const around = inflate({ ...rect, x: 0, y: 0 }, 13)
      return [{ x: rect.x, y: rect.y, strokes: [loop(around, seed)] }]
    }
    case 'underline': {
      const under = text ?? rect
      const y = under.height + 5
      const line = rough.line(-3, y, under.width + 3, y - 2, { ...roughOptions(seed), roughness: 1.6 })
      return [{ x: under.x, y: under.y, strokes: roughStrokes(line, 4) }]
    }
  }
}

const outlines = new WeakMap<BoardElement, Stroke[]>()

/** A box never changes size, so its outline is drawn up once. */
function boxOutlineOf(element: Extract<BoardElement, { type: 'box' }>, rect: Rect): Stroke[] {
  let strokes = outlines.get(element)
  if (!strokes) {
    strokes = boxOutline(element.kind, rect, element.uid)
    outlines.set(element, strokes)
  }
  return strokes
}
