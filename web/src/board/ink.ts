/** Pen strokes: everything on the board is a list of these, drawn one after another. */

import { getStroke } from 'perfect-freehand'
import type { Drawable } from 'roughjs/bin/core'
import { RoughGenerator } from 'roughjs/bin/generator'

import { cutPath, distance, pathLength, type Point } from './geometry'

export interface Stroke {
  points: Point[]
  length: number
  size: number
}

export const SHAPE_SIZE = 3.4

export const rough = new RoughGenerator()

export const roughOptions = (seed: number) => ({
  seed,
  roughness: 1.1,
  bowing: 0.8,
  disableMultiStroke: true,
})

export function makeStroke(points: Point[], size = SHAPE_SIZE): Stroke {
  return { points, length: pathLength(points), size }
}

export function seededRandom(seed: number): () => number {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const CURVE_STEPS = 12

/** Rough.js drawings as pen strokes. Curves that touch end to end stay one stroke. */
export function roughStrokes(drawing: Drawable, size = SHAPE_SIZE): Stroke[] {
  const paths: Point[][] = []
  for (const set of drawing.sets) {
    let path: Point[] = []
    for (const { op, data } of set.ops) {
      if (op === 'move') {
        const start: Point = [data[0], data[1]]
        const end = path[path.length - 1]
        if (!end || distance(end, start) > 0.5) {
          path = [start]
          paths.push(path)
        }
      } else if (op === 'lineTo') {
        path.push([data[0], data[1]])
      } else {
        const [x0, y0] = path[path.length - 1]
        const [x1, y1, x2, y2, x3, y3] = data
        for (let i = 1; i <= CURVE_STEPS; i++) {
          const t = i / CURVE_STEPS
          const u = 1 - t
          path.push([
            u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
            u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
          ])
        }
      }
    }
  }
  return paths.map((path) => makeStroke(path, size))
}

/** Split a stroke into dashes, so a dashed line is drawn dash by dash. */
export function dashed(stroke: Stroke, dash = 13, gap = 10): Stroke[] {
  const dashes: Stroke[] = []
  for (let at = 0; at < stroke.length; at += dash + gap) {
    const upTo = cutPath(stroke.points, Math.min(at + dash, stroke.length))
    const skipped = cutPath(stroke.points, at)
    dashes.push(makeStroke([skipped[skipped.length - 1], ...upTo.slice(skipped.length - 1)], stroke.size))
  }
  return dashes
}

/** Pressure that drifts gently along the stroke, like a marker's. */
function pressed(points: Point[]): [number, number, number][] {
  let along = points[0][0] + points[0][1]
  return points.map((point, i) => {
    if (i > 0) along += distance(points[i - 1], point)
    return [point[0], point[1], 0.5 + 0.16 * Math.sin(along / 31)]
  })
}

const finished = new WeakMap<Stroke, string>()

/** SVG outline of a stroke, or of its first `length` units while it is being drawn. */
export function inkPath(stroke: Stroke, length = Infinity): string {
  const done = length >= stroke.length
  const cached = done && finished.get(stroke)
  if (cached) return cached

  const d = withoutFolds(done ? stroke.points : cutPath(stroke.points, length))
    .map((points) => outlinePath(points, stroke.size, done))
    .join('')
  if (done) finished.set(stroke, d)
  return d
}

const SHARP = Math.cos(Math.PI / 3)

/** Cut a path at its sharp turns, where one outline would fold over and leave a gap. */
function withoutFolds(points: Point[]): Point[][] {
  const pieces: Point[][] = [[points[0]]]
  for (let i = 1; i < points.length; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]]
    pieces[pieces.length - 1].push(b)
    if (!c) break
    const size = distance(a, b) * distance(b, c)
    const along = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])
    if (size > 0 && along / size < SHARP) pieces.push([b])
  }
  return pieces
}

function outlinePath(points: Point[], size: number, done: boolean): string {
  const outline = getStroke(pressed(points), {
    size,
    thinning: 0.3,
    // Guessing pressure from speed thins the line to nothing at sharp turns
    simulatePressure: false,
    smoothing: 0.5,
    streamline: 0.15,
    last: done,
  })
  if (outline.length === 0) return ''
  const at = (p: number[]) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`
  let d = `M${at(outline[0])}`
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i]
    const next = outline[(i + 1) % outline.length]
    d += `Q${at(p)} ${at([(p[0] + next[0]) / 2, (p[1] + next[1]) / 2])}`
  }
  return `${d}Z`
}
