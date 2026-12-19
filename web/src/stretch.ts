/** Makes speech faster without making the voice higher. */

/** Seconds of each piece, and how far to look for one that carries on smoothly from the last. */
const PIECE = 0.015
const SEARCH = 0.01
/** Comparing every fourth sample is enough to find the right neighbourhood. */
const COARSE = 4

/** Skips through the samples in short pieces, each chosen to fit the last and blended into it. */
export function stretch(samples: Float32Array<ArrayBuffer>, sampleRate: number, speed: number): Float32Array<ArrayBuffer> {
  if (speed === 1) return samples
  const piece = Math.round(PIECE * sampleRate)
  const search = Math.round(SEARCH * sampleRate)
  const result = new Float32Array(Math.round(samples.length / speed))
  const at = (i: number) => samples[i] ?? 0

  /** How badly a piece at `start` would carry on from what comes at `follows`. */
  const misfit = (start: number, follows: number, every: number) => {
    let sum = 0
    for (let i = 0; i < piece; i += every) sum += Math.abs(at(start + i) - at(follows + i))
    return sum
  }
  const best = (from: number, to: number, step: number, follows: number, every: number) => {
    let [found, least] = [from, Infinity]
    for (let start = from; start <= to; start += step) {
      const miss = misfit(start, follows, every)
      if (miss < least) [found, least] = [start, miss]
    }
    return found
  }

  /** Where the last piece would carry on. */
  let follows = 0
  for (let to = 0; to < result.length; to += piece) {
    const middle = Math.round(to * speed)
    const near = best(Math.max(0, middle - search), middle + search, COARSE, follows, COARSE)
    const start = best(Math.max(0, near - COARSE), near + COARSE, 1, follows, 1)
    for (let i = 0; i < piece && to + i < result.length; i++) {
      const share = 0.5 - 0.5 * Math.cos((Math.PI * i) / piece)
      result[to + i] = at(follows + i) * (1 - share) + at(start + i) * share
    }
    follows = start + piece
  }
  return result
}
