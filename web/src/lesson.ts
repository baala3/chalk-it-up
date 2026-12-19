/** Plays a lesson: the voice leads, and the pen follows it word by word. */

import type { Engine } from './board/engine'
import type { PreparedStep } from './board/model'
import { APPROACH, cueTime, schedule, type Slot, type Word } from './board/schedule'
import type { Step } from './board/script'
import { type Speech, type Voice, withHolds } from './voice'

/** Time to take in a finished step, once both the voice and the pen are done. */
const PAUSE_AFTER_STEP = 0.8
/** A guess at how long a step takes to say, until its voice arrives. */
const SECONDS_PER_WORD = 0.37

/** A step, as shown on the progress bar. */
export interface Part {
  say: string
  seconds: number
  /** Whether its voice is here, so that it can be played. */
  ready: boolean
  /** How much of it has been taught, from 0 to 1. */
  done: number
}

export type LessonState = 'idle' | 'ready' | 'thinking' | 'teaching' | 'paused'

export class Lesson {
  saying = ''
  /** The words of the current step, with when each is heard. */
  private words: Word[] = []
  private running = false
  /** Waiting for the learner to press Start, as sound needs a click. */
  private held = false
  private paused = false
  /** No more steps are coming, though the voice for some may be. */
  private complete = false
  private ended = false
  /** Taught to its last step, and not just cut off. */
  finished = false
  /** Everything that has arrived, kept for a restart. Steps arrive ahead of their voice. */
  private steps: Step[] = []
  /** The voice of each step. The ones before `from` arrive last. */
  private speeches: (Speech | undefined)[] = []
  /** The step this lesson starts at. What came before it is put on the board at once. */
  private from = 0
  /** Whether the board has yet to be given what came before. */
  private bare = false
  /** How many steps have been taught, with the one under way. */
  private taught = 0
  /** `reach` is how many seconds before its slot the pen sets off. */
  private current: { step: PreparedStep; slots: Slot[]; length: number; reach: number } | null = null
  private finishedAt: number | null = null
  private preparing = false
  private run = 0

  private readonly engine: Engine
  private readonly voice: Voice

  constructor(engine: Engine, voice: Voice) {
    this.engine = engine
    this.voice = voice
  }

  get state(): LessonState {
    if (!this.running) return 'idle'
    if (this.held) return 'ready'
    if (this.paused) return 'paused'
    return this.saying ? 'teaching' : 'thinking'
  }

  /** How many times faster than usual it is taught. */
  get speed(): number {
    return this.voice.speed
  }

  setSpeed(speed: number): void {
    this.voice.speed = speed
  }

  /** The sentence being spoken, word by word, and how much of it has been said. */
  get caption(): { word: string; said: boolean }[] {
    // Also right for a step that is over, whose last words stay up until the next one is laid out
    const now = this.voice.position
    const next = this.words.findIndex(({ start }) => start > now)
    const at = Math.max(0, (next < 0 ? this.words.length : next) - 1)
    const ends = (word: Word) => /[.!?]["')]*$/.test(word.word)
    const from = this.words.slice(0, at).findLastIndex(ends) + 1
    const end = this.words.findIndex((word, i) => i >= at && ends(word))
    return this.words
      .slice(from, end < 0 ? undefined : end + 1)
      .map(({ word, start }) => ({ word, said: start <= now }))
  }

  /** Clear the board, ready for the steps of a new lesson, to be taught from the one numbered `from`. */
  start(from = 0): void {
    this.stop()
    this.from = from
    this.rewind()
    this.running = true
    this.held = !this.voice.allowed
  }

  /** The learner pressed Start. */
  begin(): void {
    this.held = false
    this.voice.resume()
  }

  /** The whole lesson so far, for the progress bar. */
  get parts(): Part[] {
    const at = this.taught - 1
    return this.steps.map(({ say }, i) => {
      const speech = this.speeches[i]
      const heard = i === at && this.current ? this.voice.position / this.current.length : 1
      return {
        say,
        seconds: speech ? speech.samples.length / speech.sampleRate : say.split(' ').length * SECONDS_PER_WORD,
        ready: speech !== undefined,
        done: i <= at ? Math.min(1, Math.max(0, heard)) : 0,
      }
    })
  }

  /** Carry on from the step numbered `index`, with everything before it on the board. */
  async jump(index: number): Promise<void> {
    if (!this.speeches[index]) return
    this.halt()
    this.bare = false
    const { run } = this
    this.running = this.preparing = true
    this.taught = index
    await this.engine.jump(this.steps.slice(0, index), this.steps.slice(index))
    if (run === this.run) this.preparing = false
  }

  /** End the lesson where it is, and wait for steps to add to it. Returns those already taught. */
  continueFrom(): Step[] {
    const { taught, current } = this
    this.engine.finish(current?.slots.map(({ index }) => current.step.actions[index]) ?? [])
    this.halt()
    this.steps = this.steps.slice(0, taught)
    this.speeches = this.speeches.slice(0, taught)
    this.taught = taught
    // The learner may have gone back to before the start
    if (this.from >= taught) this.from = 0
    this.complete = this.ended = false
    this.running = true
    return this.steps
  }

  /** The numbers of the steps that have no voice yet. */
  get unheard(): number[] {
    return this.steps.flatMap((_, i) => (this.speeches[i] ? [] : [i]))
  }

  /** Teach the same lesson again from where it started. The rest of it may still be on its way. */
  restart(): void {
    if (!this.canRestart) return
    this.wipe()
    this.rewind()
    this.running = true
  }

  private rewind(): void {
    this.taught = this.from
    this.bare = this.from > 0
  }

  get canRestart(): boolean {
    return !this.held && (this.running || this.speeches.length > 0)
  }

  add(step: Step): void {
    if (!this.ended) this.steps.push(step)
  }

  /** The voice for the step numbered `index`. */
  speak(index: number, speech: Speech): void {
    if (!this.ended) this.speeches[index] = speech
  }

  /** All the steps are here. */
  written(): void {
    this.complete = true
  }

  /** Nothing more is coming. The steps already here are still taught. */
  end(): void {
    this.ended = true
  }

  /** Clear the board and forget the lesson. */
  stop(): void {
    this.wipe()
    this.steps = []
    this.speeches = []
    this.from = 0
    this.complete = this.ended = false
  }

  private wipe(): void {
    this.halt()
    this.bare = false
    this.engine.clear()
  }

  private halt(): void {
    this.run++
    this.voice.stop()
    this.taught = 0
    this.current = null
    this.running = this.held = this.paused = this.preparing = this.finished = false
    this.saying = ''
    this.words = []
  }

  pause(): void {
    if (!this.running || this.held || this.paused) return
    this.paused = true
    this.voice.pause()
    this.engine.pause()
  }

  resume(): void {
    if (!this.paused) return
    this.paused = false
    this.voice.resume()
    this.engine.resume()
  }

  tick(dt: number): void {
    // Only the teaching is faster, not what the board does by itself
    this.engine.tick(this.state === 'teaching' ? dt * this.speed : dt)
    if (!this.running || this.held || this.paused) return
    if (!this.current) {
      if (!this.preparing) void this.next()
      return
    }

    const now = this.voice.position
    const { step, slots, length } = this.current
    while (slots.length > 0 && slots[0].start - this.current.reach <= now) {
      const { index, duration } = slots.shift()!
      void this.engine.perform(step.actions[index], duration, this.current.reach)
      this.current.reach = APPROACH
    }
    if (slots.length > 0 || this.engine.busy || now < length) return
    this.finishedAt ??= now
    if (now >= this.finishedAt + PAUSE_AFTER_STEP) this.current = null
  }

  private async next(): Promise<void> {
    const speech = this.speeches[this.taught]
    if (!speech) {
      this.saying = ''
      this.words = []
      this.finished = this.complete && this.taught >= this.steps.length
      if (this.finished) this.engine.sign()
      if (this.ended || this.finished) this.running = false
      return
    }
    if (this.bare) return this.jump(this.taught)
    const step = this.steps[this.taught]
    const { run } = this
    this.preparing = true
    const prepared = await this.engine.prepare(step, this.steps.slice(this.taught + 1))
    if (run !== this.run) return
    this.preparing = false
    for (const reason of prepared.skipped) console.warn(`Skipped ${reason}`)

    const { slots, holds } = schedule(timings(prepared, speech.words, this.engine), speech.words)
    const samples = withHolds(speech, holds)
    this.taught++
    this.current = { step: prepared, slots, length: samples.length / speech.sampleRate, reach: this.engine.reach }
    this.finishedAt = null
    this.saying = step.say
    this.words = speech.words.map(({ word, start }) => ({
      word,
      start: holds.reduce((time, { at, seconds }) => (at <= start ? time + seconds : time), start),
    }))
    // Let the board finish making room, and the pen arrive, before the first cue
    const ready = Math.max(this.current.reach, this.engine.settling)
    const lead = slots.length > 0 ? Math.max(0, ready - slots[0].start) : 0
    this.voice.play(samples, speech.sampleRate, lead)
    // The student may have interrupted while the step was being laid out
    if (this.paused) this.voice.pause()
  }
}

function timings(
  { actions }: PreparedStep,
  words: Word[],
  engine: Engine,
) {
  const drawnBy = new Map(
    actions.flatMap((a, i) => (a.type === 'draw' ? [[a.element.uid, i] as const] : [])),
  )
  const title = actions.findIndex((a) => a.type === 'draw' && a.element.type === 'title')
  return actions.map((action, i) => {
    const needs: number[] = []
    if (action.type === 'erase') needs.push(action.uid)
    else if (action.element.type === 'arrow') needs.push(action.element.from, action.element.to)
    else if (action.element.type === 'note') needs.push(action.element.near)
    else if (action.element.type === 'group') needs.push(...action.element.members)
    else if ('target' in action.element) needs.push(action.element.target)
    return {
      cueAt: cueTime(action.cue, words),
      // Names are written as they are said; anything else may come a little after
      onCue: action.type === 'draw' && ['box', 'group'].includes(action.element.type),
      natural: engine.naturalDuration(action),
      // A diagram is headed before it is drawn
      after: [...(title >= 0 && i > title ? [title] : []), ...needs.flatMap((uid) => drawnBy.get(uid) ?? [])],
    }
  })
}
