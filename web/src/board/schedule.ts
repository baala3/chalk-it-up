/** Decides when the pen starts each action, how fast it draws, and where the voice waits for it. */

export interface Timed {
  /** When its cue word is spoken, in seconds into the step. */
  cueAt: number
  /** Whether the pen must start as the cue is said, even if the voice has to wait. */
  onCue?: boolean
  /** How long it takes at an easy pace. */
  natural: number
  /** Indexes of earlier actions that must be drawn first. */
  after: number[]
}

export interface Slot {
  index: number
  /** When the pen touches the board. It sets off `APPROACH` seconds sooner. */
  start: number
  duration: number
}

/** The pen will hurry to this share of its easy pace, but no further: it must stay easy to follow. */
const FASTEST = 0.75

/** Seconds the pen takes to reach the place it draws next. */
export const APPROACH = 0.45

export interface Word {
  word: string
  start: number
}

/** A silence to add to the voice. */
export interface Hold {
  /** Where, in seconds into the speech as it was recorded. */
  at: number
  seconds: number
}

/** Slots are in seconds of speech with the holds added. */
export interface Plan {
  slots: Slot[]
  holds: Hold[]
}

/** Being this late for a cue goes unnoticed. */
const LATE = 0.05

export function schedule(actions: Timed[], words: Word[] = []): Plan {
  const cues: number[] = []
  for (const { cueAt, after } of actions) {
    cues.push(Math.max(cueAt, ...after.map((i) => cues[i])))
  }
  const order = actions.map((_, index) => index).sort((a, b) => cues[a] - cues[b] || a - b)

  const holds: Hold[] = []
  let held = 0
  let free = -Infinity
  let lastCue = 0
  const slots = order.map((index, i) => {
    const { natural, onCue, cueAt } = actions[index]
    const cue = cues[index]
    const late = free - (cue + held)
    // A wait can only go after the last cue, or that one would come late in turn
    if (onCue && cue === cueAt && cue > lastCue && late > LATE) {
      holds.push({ at: pauseBefore(cue, lastCue, words), seconds: late })
      held += late
    }
    lastCue = cue
    const start = Math.max(cue + held, free)
    const next = i + 1 < order.length ? cues[order[i + 1]] + held : Infinity
    const duration = Math.min(natural, Math.max(next - APPROACH - start, natural * FASTEST))
    free = start + duration + APPROACH
    return { index, start, duration }
  })
  return { slots, holds }
}

/** The best place to wait before a cue: after the last punctuation, or else just before the cue. */
function pauseBefore(cue: number, after: number, words: Word[]): number {
  const pauses = words.filter(
    ({ start }, i) => i > 0 && start > after && start <= cue && /[,.;:!?]$/.test(words[i - 1].word),
  )
  return pauses.at(-1)?.start ?? cue
}

const normalise = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g) ?? []

/** When a cue is spoken, given each narration word's start time. No match means the start. */
export function cueTime(cue: string | undefined, words: Word[]): number {
  const wanted = normalise(cue ?? '')
  if (wanted.length === 0) return 0
  const spoken = words.flatMap(({ word, start }) => normalise(word).map((part) => ({ part, start })))
  const at = spoken.findIndex((_, i) => wanted.every((w, j) => spoken[i + j]?.part === w))
  return at < 0 ? 0 : spoken[at].start
}
