import { describe, expect, test } from 'vitest'

import { Engine } from '../src/board/engine'
import { cueTime } from '../src/board/schedule'
import type { Step } from '../src/board/script'
import { Lesson } from '../src/lesson'
import type { Speech, Voice } from '../src/voice'
import { LESSONS } from './helpers'

const RATE = 1000
const SECONDS_PER_WORD = 0.37

/** Each sample holds its own time, so a heard sample says which moment of the speech it is. */
function speak(step: Step): Speech {
  const words = step.say.split(/\s+/).map((word, i) => ({ word, start: i * SECONDS_PER_WORD }))
  const samples = Float32Array.from({ length: words.length * SECONDS_PER_WORD * RATE }, (_, i) => i / RATE)
  return { words, samples, sampleRate: RATE }
}

const spoken = (lesson: Lesson, said: boolean) =>
  lesson.caption.filter((word) => word.said === said).map(({ word }) => word).join(' ')

test('the caption shows one sentence at a time, and how far the voice has got', async () => {
  const voice = new FakeVoice()
  const lesson = new Lesson(new Engine(), voice)
  const step = { say: 'This is first. Then comes another one.', draw: [] }
  lesson.start()
  lesson.add(step)
  lesson.speak(0, speak(step))
  lesson.tick(0)
  await Promise.resolve()
  await Promise.resolve()
  voice.position = 1.5 * SECONDS_PER_WORD
  expect([spoken(lesson, true), spoken(lesson, false)]).toEqual(['This is', 'first.'])
  voice.position = 3.5 * SECONDS_PER_WORD
  expect([spoken(lesson, true), spoken(lesson, false)]).toEqual(['Then', 'comes another one.'])
  voice.position = 60
  expect(spoken(lesson, true)).toBe('Then comes another one.')
  lesson.stop()
  expect(lesson.caption).toEqual([])
})

class FakeVoice implements Voice {
  allowed = true
  speed = 1
  position = 0
  samples = new Float32Array()
  play(samples: Float32Array<ArrayBuffer>, _: number, lead: number) {
    this.samples = samples
    this.position = -lead
  }
  /** When a moment of the original speech is heard. */
  heard = (time: number) => this.samples.findIndex((t) => t >= time) / RATE
  pause() {}
  resume() {}
  stop() {}
}

describe.each(LESSONS)('%s', (name, steps) => {
  // The pen has to keep up with the voice at every speed, which one lesson is enough to show
  test.each(name === LESSONS[0][0] ? [1, 5] : [1])('at %sx, is drawn slowly enough to follow, with each name written as it is said', async (speed) => {
    const engine = new Engine()
    const voice = new FakeVoice()
    const lesson = new Lesson(engine, voice)
    lesson.setSpeed(speed)
    // Layout takes real time, which the lesson's clock should not count
    let laidOut: Promise<unknown> = Promise.resolve()
    let step = steps[0]
    const { prepare } = engine
    engine.prepare = (next, later) => {
      step = next
      const prepared = prepare.call(engine, next, later)
      laidOut = prepared
      return prepared
    }
    lesson.start()
    for (const next of steps) lesson.add(next)
    steps.forEach((next, i) => lesson.speak(i, speak(next)))
    lesson.end()

    const dt = 1 / 60
    const late: number[] = []
    let time = 0
    let held = 0
    let quickest = 0
    let before = new Map<number, number>()
    while (lesson.state !== 'idle' && time < 600) {
      voice.position += dt * speed
      lesson.tick(dt)
      await laidOut
      time += dt
      const now = new Map([...engine.drawings.values()].map((d) => [d.uid, d.inked]))
      let drawn = 0
      for (const [uid, inked] of now) {
        const was = before.get(uid) ?? 0
        drawn += Math.max(0, inked - was)
        const element = engine.model.elements.get(uid)
        if (was > 0 || inked === 0 || element?.type !== 'box') continue
        const action = step.draw.find((a) => a.op === 'box' && a.id === element.id)
        if (action?.cue) {
          const cue = cueTime(action.cue, speak(step).words)
          late.push(voice.position - voice.heard(cue))
        }
      }
      if (engine.settling === 0) quickest = Math.max(quickest, drawn / dt / speed)
      before = now
      held = Math.max(held, voice.samples.filter((t) => t === 0).length / RATE)
    }
    if (process.env.PACE) {
      const worst = Math.max(...late.map(Math.abs))
      process.stderr.write(
        `${name}: ${time.toFixed(0)} s, names off by at most ${(worst * 1000).toFixed(0)} ms, longest hold in a step ${held.toFixed(1)} s, quickest ${quickest.toFixed(0)}\n`,
      )
    }
    expect(lesson.state).toBe('idle')
    // The line speed of 360 with the most hurry is 480, plus a little for rounding
    expect(quickest).toBeLessThan(550)
    // Claude Haiku's lessons give no cues, so they have no names to check
    const cued = steps.some(({ draw }) => draw.some((action) => action.op === 'box' && action.cue))
    expect(late.length > 0).toBe(cued)
    for (const seconds of late) expect(Math.abs(seconds)).toBeLessThan(0.15 * speed)
  }, 60_000)
})
