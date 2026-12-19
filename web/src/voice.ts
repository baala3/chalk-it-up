/** Plays the tutor's voice, and tells the pen how far into it the listener is. */

import type { Hold, Word } from './board/schedule'
import { stretch } from './stretch'

export interface Speech {
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
  words: Word[]
}

export interface Voice {
  /** How many times faster than it was recorded. All times are in seconds of the recording. */
  speed: number
  /** Start speaking after `lead` seconds. */
  play(samples: Float32Array<ArrayBuffer>, sampleRate: number, lead: number): void
  /** Seconds into the speech as heard: negative before it starts, and running on after it ends. */
  readonly position: number
  /** Whether the browser lets it make a sound. It does not until the page is clicked. */
  readonly allowed: boolean
  pause(): void
  resume(): void
  /** Fall silent and forget the speech. */
  stop(): void
}

/** Seconds to fade out where the speed changes, so that it does not click. */
const FADE_OUT = 0.01

/** Uses the sound card's clock, so the pen cannot drift away from the words. */
export class SpeakerVoice implements Voice {
  private context: AudioContext | null = null
  private source: { node: AudioBufferSourceNode; gain: GainNode } | null = null
  private speech: { samples: Float32Array<ArrayBuffer>; sampleRate: number } | null = null
  private rate = 1
  /** At this time on the context's clock, it was this far into the speech. */
  private since = 0
  private offset = 0
  private reached = -Infinity

  play(samples: Float32Array<ArrayBuffer>, sampleRate: number, lead: number): void {
    this.source?.node.stop()
    this.speech = { samples, sampleRate }
    this.reached = -Infinity
    this.playFrom(-lead)
  }

  get speed(): number {
    return this.rate
  }

  set speed(speed: number) {
    if (speed === this.rate) return
    const at = this.played
    this.rate = speed
    if (!this.speech || !this.context) return
    if (this.source) {
      const { currentTime } = this.context
      this.source.gain.gain.setValueAtTime(1, currentTime)
      this.source.gain.gain.linearRampToValueAtTime(0, currentTime + FADE_OUT)
      this.source.node.stop(currentTime + FADE_OUT)
    }
    this.playFrom(at)
  }

  private playFrom(offset: number): void {
    const context = this.ready()
    const { samples, sampleRate } = this.speech!
    this.since = context.currentTime
    this.offset = offset
    this.source = null
    const rest = samples.subarray(Math.round(Math.max(0, offset) * sampleRate))
    const sound = stretch(rest, sampleRate, this.rate)
    if (sound.length === 0) return
    const buffer = context.createBuffer(1, sound.length, sampleRate)
    buffer.copyToChannel(sound, 0)
    const node = new AudioBufferSourceNode(context, { buffer })
    const gain = new GainNode(context)
    node.connect(gain).connect(context.destination)
    node.start(this.since + Math.max(0, -offset) / this.rate)
    this.source = { node, gain }
  }

  /** Seconds into the speech as sent to the speakers. */
  private get played(): number {
    return this.context ? this.offset + (this.context.currentTime - this.since) * this.rate : 0
  }

  get position(): number {
    if (!this.context) return 0
    // Sound leaves the speakers a little after it is played, more so over Bluetooth
    const heard = this.played - (this.context.outputLatency || 0) * this.rate
    // The latency is an estimate that changes, and the pen must not go back
    this.reached = Math.max(this.reached, heard)
    return this.reached
  }

  get allowed(): boolean {
    return navigator.userActivation.hasBeenActive
  }

  pause(): void {
    void this.context?.suspend()
  }

  resume(): void {
    void this.context?.resume()
  }

  stop(): void {
    this.source?.node.stop()
    this.source = this.speech = null
    // Browsers allow sound only after a click, and this runs on the click that starts a lesson
    void this.ready().resume()
  }

  private ready(): AudioContext {
    this.context ??= new AudioContext()
    return this.context
  }
}

/** How far a cut may move to find a quieter spot, and how long it takes to fade there. */
const SEARCH = 0.06
const WINDOW = 0.01
const FADE = 0.005

/** The speech with silences added, each cut at the quietest point nearby. */
export function withHolds({ samples, sampleRate }: Speech, holds: Hold[]): Float32Array<ArrayBuffer> {
  if (holds.length === 0) return samples
  const gaps = holds.map(({ seconds }) => Math.round(seconds * sampleRate))
  const result = new Float32Array(samples.length + gaps.reduce((sum, gap) => sum + gap, 0))
  const fade = Math.round(FADE * sampleRate)
  let [from, to] = [0, 0]
  for (const [i, { at }] of holds.entries()) {
    const cut = Math.max(from, quietest(samples, sampleRate, at))
    result.set(samples.subarray(from, cut), to)
    if (i > 0) fadeIn(result, to, fade)
    to += cut - from
    for (let n = 0; n < Math.min(fade, to); n++) result[to - 1 - n] *= n / fade
    to += gaps[i]
    from = cut
  }
  result.set(samples.subarray(from), to)
  fadeIn(result, to, fade)
  return result
}

function fadeIn(samples: Float32Array, at: number, length: number): void {
  for (let n = 0; n < length && at + n < samples.length; n++) samples[at + n] *= n / length
}

function quietest(samples: Float32Array, sampleRate: number, at: number): number {
  const half = Math.max(1, Math.round((WINDOW / 2) * sampleRate))
  let best = Math.min(samples.length, Math.round(at * sampleRate))
  let least = Infinity
  for (let t = -SEARCH; t <= SEARCH / 3; t += WINDOW / 4) {
    const middle = Math.round((at + t) * sampleRate)
    if (middle < half || middle + half > samples.length) continue
    let energy = 0
    for (let n = middle - half; n < middle + half; n++) energy += samples[n] ** 2
    if (energy < least) [best, least] = [middle, energy]
  }
  return best
}
