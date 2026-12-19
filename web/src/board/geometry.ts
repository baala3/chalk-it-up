export type Point = [number, number]

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** From 0 to 1, setting off and arriving gently. */
export const ease = (t: number) => t * t * (3 - 2 * t)

export const lerpRect = (a: Rect, b: Rect, t: number): Rect => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  width: lerp(a.width, b.width, t),
  height: lerp(a.height, b.height, t),
})

export const inflate = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  width: r.width + 2 * by,
  height: r.height + 2 * by,
})

export function union(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  }
}

export const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])

export function pathLength(points: Point[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i])
  return total
}

/** The first `length` units of a path, ending exactly there. */
export function cutPath(points: Point[], length: number): Point[] {
  const kept: Point[] = [points[0]]
  let left = length
  for (let i = 1; i < points.length; i++) {
    const step = distance(points[i - 1], points[i])
    if (step >= left) {
      const t = step === 0 ? 0 : left / step
      kept.push([lerp(points[i - 1][0], points[i][0], t), lerp(points[i - 1][1], points[i][1], t)])
      return kept
    }
    kept.push(points[i])
    left -= step
  }
  return kept
}

/** `count` points evenly spaced along a path. */
export function resample(points: Point[], count: number): Point[] {
  const total = pathLength(points)
  const out: Point[] = [points[0]]
  let segment = 1
  let before = 0
  for (let i = 1; i < count - 1; i++) {
    const at = (total * i) / (count - 1)
    while (
      segment < points.length - 1 &&
      before + distance(points[segment - 1], points[segment]) < at
    ) {
      before += distance(points[segment - 1], points[segment])
      segment++
    }
    const step = distance(points[segment - 1], points[segment])
    const t = step === 0 ? 0 : (at - before) / step
    out.push([
      lerp(points[segment - 1][0], points[segment][0], t),
      lerp(points[segment - 1][1], points[segment][1], t),
    ])
  }
  out.push(points[points.length - 1])
  return out
}
