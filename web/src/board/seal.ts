/** The mark under a finished lesson: a green disc, with a tick rubbed out of it by the other end of the pencil. */

import type { Drawing } from './engine'
import { ease, lerp, type Point, type Rect } from './geometry'
import { makeStroke, type Stroke } from './ink'
import { Motion } from './pace'
import type { Part } from './shapes'

const RADIUS = 50
/** With the ends of its outline, which do not quite meet. */
const SIZE = 2 * RADIUS + 10
/** Clear of a circle round the lowest box. */
const GAP = 45
const GREEN = '#0f7a55'
const BOARD = '#ffffff'
/** Seconds to turn the pencil over. */
const TURN = 0.55

/** Once round, a little unevenly, from the top left. */
function outline(): Stroke {
  const points = Array.from({ length: 49 }, (_, i): Point => {
    const angle = -2 + (i / 48) * (2 * Math.PI + 0.28)
    const radius = RADIUS * (1 + 0.045 * Math.sin(angle * 2 + 0.6) - (0.05 * i) / 48)
    return [radius * Math.cos(angle) * 1.04, radius * Math.sin(angle)]
  })
  return makeStroke(points, 5.5)
}

/** Lines side by side, there and back, from the top left to the bottom right. */
function shading(): Stroke[] {
  const reach = RADIUS - 2
  const strokes: Stroke[] = []
  for (let across = 3 - reach; across < reach - 2; across += 5.25) {
    const half = Math.sqrt(reach ** 2 - across ** 2) - 2
    const ends = strokes.length % 2 === 0 ? [-half, half] : [half, -half]
    strokes.push(makeStroke(ends.map((along): Point => [(across + along) * Math.SQRT1_2, (across - along) * Math.SQRT1_2]), 5.6))
  }
  return strokes
}

function curve(from: Point, bend: Point, to: Point): Point[] {
  return Array.from({ length: 15 }, (_, i): Point => {
    const t = i / 14
    const at = (axis: 0 | 1) => (1 - t) ** 2 * from[axis] + 2 * t * (1 - t) * bend[axis] + t ** 2 * to[axis]
    return [at(0), at(1)]
  })
}

const tick = (): Stroke =>
  makeStroke([...curve([-27, 1], [-17, 8], [-8, 21]), ...curve([-8, 21], [5, -9], [28, -26]).slice(1)], 11)

function drawing(uid: number, colour: string, parts: Part[]): Drawing {
  const motion = new Motion(parts)
  return { uid, colour, parts, inked: 0, total: motion.ink, motion, opacity: 1 }
}

export class Seal {
  readonly rect: Rect
  readonly colour = GREEN
  /** Where the pencil touches the board. */
  pen: Point
  /** How far the pencil is turned over, from 0 to 1. */
  turn = 0
  readonly drawings: [disc: Drawing, tick: Drawing]
  private time = 0

  private readonly from: Point
  private readonly approach: number

  /** Goes in the middle below `above`. The pencil comes from `from`, in `approach` seconds. */
  constructor(above: Rect, from: Point, approach: number) {
    const x = above.x + above.width / 2
    const y = above.y + above.height + GAP + SIZE / 2
    this.rect = { x: x - SIZE / 2, y: y - SIZE / 2, width: SIZE, height: SIZE }
    this.pen = this.from = from
    this.approach = approach
    this.drawings = [
      drawing(-1, GREEN, [
        { x, y, strokes: [outline()], speed: 520 },
        { x, y, strokes: shading(), speed: 1400 },
      ]),
      drawing(-2, BOARD, [{ x, y, strokes: [tick()], speed: 150 }]),
    ]
  }

  /** Move the pencil on by `dt` seconds. False if it was already done. */
  advance(dt: number): boolean {
    const [disc, tick] = this.drawings
    if (tick.inked === tick.total) return false
    this.time += dt
    const ink = this.time - this.approach
    const rub = ink - disc.motion.duration - TURN
    disc.inked = disc.motion.inkAt(Math.max(0, ink))
    tick.inked = tick.motion.inkAt(Math.max(0, rub))
    this.turn = Math.min(1, Math.max(0, 1 + rub / TURN))
    const start = disc.motion.penAt(0)!
    if (ink < 0) this.pen = between(this.from, start, this.time / this.approach)
    else if (ink < disc.motion.duration) this.pen = disc.motion.penAt(ink)!
    else if (rub < 0) this.pen = between(disc.motion.penAt(Infinity)!, tick.motion.penAt(0)!, this.turn)
    else this.pen = tick.motion.penAt(rub)!
    return true
  }
}

function between(from: Point, to: Point, progress: number): Point {
  const t = ease(progress)
  return [lerp(from[0], to[0], t), lerp(from[1], to[1], t)]
}
