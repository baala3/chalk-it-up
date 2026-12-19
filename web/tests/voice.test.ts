import { describe, expect, test } from 'vitest'

import { withHolds } from '../src/voice'

describe('withHolds', () => {
  const sampleRate = 1000
  // A steady sound with a quiet spot at 0.48 to 0.49 s
  const samples = Float32Array.from({ length: 1000 }, (_, i) => (i >= 475 && i < 495 ? 0.01 : 1))

  test('leaves speech alone when there is nothing to wait for', () => {
    expect(withHolds({ samples, sampleRate, words: [] }, [])).toBe(samples)
  })
  test('adds silence at the quiet spot nearest the word, losing nothing', () => {
    const held = withHolds({ samples, sampleRate, words: [] }, [{ at: 0.5, seconds: 0.3 }])
    expect(held.length).toBe(1300)
    const silent = held.findIndex((x) => x === 0)
    expect(silent).toBeGreaterThanOrEqual(475)
    expect(silent).toBeLessThanOrEqual(495)
    expect(held.subarray(silent, silent + 300).every((x) => x === 0)).toBe(true)
    expect(held.filter((x) => x === 1)).toHaveLength(samples.filter((x) => x === 1).length)
  })
  test('adds several silences in order', () => {
    const held = withHolds({ samples, sampleRate, words: [] }, [{ at: 0.2, seconds: 0.1 }, { at: 0.8, seconds: 0.2 }])
    expect(held.length).toBe(1300)
    expect(held[500]).toBe(1)
  })
})
