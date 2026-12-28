/** How fast the pen moves: slow enough to follow, but quick enough not to try anyone's patience. */

import { cutPath, type Point } from './geometry'
import type { Stroke } from './ink'
import type { Part } from './shapes'

/** Board units a second. A letter takes about 40 units of ink. */
const WRITING = 270
const DRAWING = 540
/** The pen off the board, between two strokes. */
const LIFTED = 1650

interface Leg {
  stroke: Stroke
  origin: Point
  /** Where the pen comes from. */
  from: Point
  /** When the pen sets off, when it touches the board, and when the stroke is done. */
  leaves: number
  lands: number
  ends: number
  /** Ink on the board before this stroke. */
  inked: number
}

/** The pen's path through some parts, at an easy pace. */
export class Motion {
  readonly duration: number
  readonly ink: number
  private readonly legs: Leg[] = []

  constructor(parts: Part[]) {
    let [time, inked] = [0, 0]
    let at: Point | null = null
    for (const { x, y, strokes, written, speed = written ? WRITING : DRAWING } of parts) {
      for (const stroke of strokes) {
        const [start, end] = [stroke.points[0], stroke.points.at(-1)!]
        const touch: Point = [x + start[0], y + start[1]]
        const from: Point = at ?? touch
        const lands = time + Math.hypot(touch[0] - from[0], touch[1] - from[1]) / LIFTED
        const ends = lands + stroke.length / speed
        this.legs.push({ stroke, origin: [x, y], from, leaves: time, lands, ends, inked })
        at = [x + end[0], y + end[1]]
        time = ends
        inked += stroke.length
      }
    }
    this.duration = time
    this.ink = inked
  }

  /** Ink on the board after `time` seconds. */
  inkAt(time: number): number {
    const leg = this.legs.find(({ ends }) => ends > time)
    if (!leg) return this.ink
    if (time <= leg.lands) return leg.inked
    return leg.inked + (leg.stroke.length * (time - leg.lands)) / (leg.ends - leg.lands)
  }

  /** When there is this much ink on the board. */
  timeAt(ink: number): number {
    const leg = this.legs.find(({ inked, stroke }) => inked + stroke.length >= ink)
    if (!leg) return this.duration
    if (leg.stroke.length === 0) return leg.ends
    return leg.lands + ((leg.ends - leg.lands) * (ink - leg.inked)) / leg.stroke.length
  }

  /** Ink on the board at the end of the stroke that reaches this much. */
  strokeEnd(ink: number): number {
    const leg = this.legs.find(({ inked, stroke }) => inked + stroke.length >= ink)
    return leg ? leg.inked + leg.stroke.length : this.ink
  }

  /** Where the pen is after `time` seconds. */
  penAt(time: number): Point | null {
    const leg = this.legs.find(({ ends }) => ends >= time) ?? this.legs.at(-1)
    if (!leg) return null
    const { stroke, origin, from, leaves, lands } = leg
    const on = (point: Point): Point => [origin[0] + point[0], origin[1] + point[1]]
    if (time < lands) {
      const t = (time - leaves) / (lands - leaves)
      const to = on(stroke.points[0])
      return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
    }
    const drawn = this.inkAt(time) - leg.inked
    if (drawn <= 0) return on(stroke.points[0])
    return on(drawn >= stroke.length ? stroke.points.at(-1)! : cutPath(stroke.points, drawn).at(-1)!)
  }
}
