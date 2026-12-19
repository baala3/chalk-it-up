/** The bubble at the top that says something is on its way, and the pen's way round it. In pixels. */

import type { Point } from './geometry'

export const BUBBLE = { top: 24, width: 284, height: 46 }
/** How large the pen is there. On the board its size depends on the view. */
export const PEN_SIZE = 0.5
/** Between the edge of the bubble and the pen. */
const OUTSIDE = 5
/** Seconds for one time round, and to get up to that speed. */
const ROUND = 2.8
const SPEED_UP = 0.6
/** The share of the way round that is inked behind the pen. */
const TRAIL = 0.4

const RADIUS = BUBBLE.height / 2 + OUTSIDE
const LEFT = BUBBLE.height / 2
const RIGHT = BUBBLE.width - LEFT
const [TOP, BOTTOM] = [-OUTSIDE, BUBBLE.height + OUTSIDE]
const MIDDLE = BUBBLE.width / 2
const STRAIGHT = RIGHT - LEFT
const TURN = Math.PI * RADIUS
const LENGTH = 2 * (STRAIGHT + TURN)

/** Clockwise from the middle of the top, as an SVG path. */
export const OUTLINE = `M${MIDDLE} ${TOP} H${RIGHT} A${RADIUS} ${RADIUS} 0 0 1 ${RIGHT} ${BOTTOM} H${LEFT} A${RADIUS} ${RADIUS} 0 0 1 ${LEFT} ${TOP} Z`

/** A place on the outline, from the top left corner of the bubble. `share` is 1 for each time round. */
export function onOutline(share: number): Point {
  let along = (share % 1) * LENGTH
  if (along < STRAIGHT / 2) return [MIDDLE + along, TOP]
  along -= STRAIGHT / 2
  if (along < TURN) return [RIGHT + RADIUS * Math.sin(along / RADIUS), BUBBLE.height / 2 - RADIUS * Math.cos(along / RADIUS)]
  along -= TURN
  if (along < STRAIGHT) return [RIGHT - along, BOTTOM]
  along -= STRAIGHT
  if (along < TURN) return [LEFT - RADIUS * Math.sin(along / RADIUS), BUBBLE.height / 2 + RADIUS * Math.cos(along / RADIUS)]
  return [LEFT + along - TURN, TOP]
}

/** How far round the pen is, `seconds` after it got there. It starts from a standstill. */
export const shareRound = (seconds: number) =>
  (seconds < SPEED_UP ? seconds ** 2 / (2 * SPEED_UP) : seconds - SPEED_UP / 2) / ROUND

/** The ink behind the pen: its length, and where it starts. */
export function trailAt(share: number): { length: number; start: number } {
  const length = Math.min(TRAIL, share)
  return { length, start: share - length }
}
