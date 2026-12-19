import { describe, expect, test } from 'vitest'

import { stretch } from '../src/stretch'

const RATE = 24000
/** Two seconds of a voice-like buzz. */
const buzz = Float32Array.from({ length: 2 * RATE }, (_, i) => {
  const t = (2 * Math.PI * 140 * i) / RATE
  return 0.4 * Math.sin(t) + 0.2 * Math.sin(4 * t + 1) + 0.1 * Math.sin(7 * t + 2)
})

/** The strength of one pitch. */
function strength(samples: Float32Array, pitch: number): number {
  let [a, b] = [0, 0]
  for (const [i, sample] of samples.entries()) {
    a += sample * Math.cos((2 * Math.PI * pitch * i) / RATE)
    b += sample * Math.sin((2 * Math.PI * pitch * i) / RATE)
  }
  return (2 * Math.hypot(a, b)) / samples.length
}

describe('stretch', () => {
  test.each([1.25, 1.5, 2, 3, 5])('%sx is shorter, at the same pitch and without clicks', (speed) => {
    const fast = stretch(buzz, RATE, speed)
    expect(fast.length).toBe(Math.round(buzz.length / speed))
    expect(strength(fast, 140)).toBeGreaterThan(0.3)
    expect(strength(fast, 140 * speed)).toBeLessThan(0.1)
    const step = (samples: Float32Array) => Math.max(...samples.slice(1).map((s, i) => Math.abs(s - samples[i])))
    expect(step(fast)).toBeLessThan(1.5 * step(buzz))
  })
  test('keeps everything in its place', () => {
    const late = new Float32Array(2 * RATE)
    late.set(buzz.subarray(0, RATE), RATE)
    const fast = stretch(late, RATE, 2)
    const starts = fast.findIndex((s) => Math.abs(s) > 0.1) / RATE
    expect(Math.abs(starts - 0.5)).toBeLessThan(0.03)
  })
  test('leaves normal speed alone', () => expect(stretch(buzz, RATE, 1)).toBe(buzz))
})
