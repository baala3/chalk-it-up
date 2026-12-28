import { describe, expect, test } from 'vitest'

import { Engine } from '../src/board/engine'
import { writable } from '../src/board/font'
import { write } from '../src/board/handwriting'
import { BoardModel } from '../src/board/model'
import { APPROACH, cueTime, schedule } from '../src/board/schedule'
import type { Action } from '../src/board/script'

const step = (...draw: Action[]) => ({ say: 'Words.', draw })
const box = (id: string): Action => ({ op: 'box', id, label: id })

describe('handwriting', () => {
  test('wraps to the width it is given', () => {
    const text = write('a rather long label for one box', { size: 28, maxWidth: 150, seed: 1 })
    expect(text.width).toBeLessThanOrEqual(150)
    expect(text.height).toBeGreaterThan(28 * 2)
  })
  test('keeps every line of a bullet point clear of its dot', () => {
    const text = write('one machine is a single point of failure', { size: 20, maxWidth: 150, seed: 1, bullet: true })
    const [dot, ...letters] = text.strokes
    const right = Math.max(...dot.points.map(([x]) => x))
    expect(Math.min(...letters.flatMap((s) => s.points.map(([x]) => x)))).toBeGreaterThan(right)
    expect(text.width).toBeLessThanOrEqual(150)
  })
  test('splits a word that cannot fit on a line', () => {
    expect(write('supercalifragilistic', { size: 28, maxWidth: 100, seed: 1 }).width).toBeLessThanOrEqual(100)
  })
  test('replaces characters the font does not have', () => {
    expect(writable('it\u2019s \u0101')).toBe("it's a")
    expect(writable('\u{1f600}')).toBe('?')
  })
})

describe('symbols', () => {
  test('are drawn as themselves', () => {
    const text = 'αβγδεζηθικλμνξπρστυφχψω ΓΔΘΛΞΠΣΦΨΩ ±×÷≤≥≠≈≡∞∂∇∫∑∏√∈∉⊂⊆∪∩∅∀∃∧∨¬→⇒↔⊕⊗ℝℕℤ 2ⁿ xᵢ'
    expect(writable(text)).toBe(text)
  })
  test('that are struck through do not lose the line', () => {
    expect(writable('\u2284 \u2288 \u21cf')).toBe('\u2284 \u2288 \u21cf')
  })
})

describe('board model', () => {
  test('skips actions that make no sense and keeps the rest', () => {
    const { actions, skipped } = new BoardModel().prepare(
      step(box('a'), box('a'), { op: 'arrow', from: 'a', to: 'ghost' }, { op: 'arrow', from: 'a', to: 'a' }, box('b')),
    )
    expect(actions).toHaveLength(2)
    expect(skipped).toHaveLength(3)
  })
  test('erasing a box takes its arrows, notes and marks with it', () => {
    const model = new BoardModel()
    model.prepare(
      step(
        box('a'), box('b'), { op: 'arrow', id: 'ab', from: 'a', to: 'b' },
        { op: 'note', text: 'n', near: 'a' }, { op: 'highlight', target: 'ab' },
      ),
    )
    const [erase] = model.prepare(step({ op: 'erase', target: 'a' })).actions
    model.remove(model.attachedTo(erase.type === 'erase' ? erase.uid : -1))
    expect([...model.elements.values()].map((e) => e.id)).toEqual(['b'])
  })
  test('an id can be used again in the step that erases it', () => {
    const model = new BoardModel()
    model.prepare(step(box('a')))
    expect(model.prepare(step({ op: 'erase', target: 'a' }, box('a'))).skipped).toEqual([])
  })
  test('a new diagram leaves the last one alone and may use its ids', () => {
    const model = new BoardModel()
    const { skipped } = model.prepare(
      step(
        { op: 'diagram', title: 'One' }, box('a'), box('b'), { op: 'diagram', title: 'Two' }, box('a'),
        { op: 'highlight', target: 'b' },
      ),
    )
    expect(skipped).toEqual(['highlight: unknown id "b"'])
    expect(model.sections.map((section) => section.size)).toEqual([3, 2])
    expect(model.elements.size).toBe(5)
  })
  test('an answer to a follow-up question starts a part of its own', () => {
    const model = new BoardModel()
    model.prepare(step(box('a')))
    const { skipped } = model.prepare({ ...step({ op: 'diagram', title: 'Inside a' }, box('a')), asked: 'More about a' })
    expect(skipped).toEqual([])
    expect(model.sections.map((section) => section.size)).toEqual([1, 2])
    expect([...model.answers]).toEqual([1])
  })
  test('a box cannot be in two groups, and an arrow cannot enter its own group', () => {
    const model = new BoardModel()
    const { skipped } = model.prepare(
      step(
        box('a'), box('b'), { op: 'group', id: 'g', label: 'G', members: ['a'] },
        { op: 'group', id: 'h', label: 'H', members: ['a', 'b'] }, { op: 'arrow', from: 'g', to: 'a' },
      ),
    )
    expect(skipped).toHaveLength(2)
  })
})

describe('schedule', () => {
  test('starts on the cue and hurries a little to reach the next one', () => {
    expect(
      schedule([
        { cueAt: 1, natural: 2, after: [] },
        { cueAt: 2, natural: 0.5, after: [] },
      ]).slots,
    ).toEqual([
      { index: 0, start: 1, duration: 1.5 },
      { index: 1, start: 2.5 + APPROACH, duration: 0.5 },
    ])
  })
  test('never draws an arrow before its boxes', () => {
    const { slots } = schedule([
      { cueAt: 3, natural: 1, after: [] },
      { cueAt: 0, natural: 1, after: [0] },
    ])
    expect(slots.map((s) => s.index)).toEqual([0, 1])
  })
  test('makes the voice wait for the pen before a name, at the last punctuation', () => {
    const words = ['One', 'box,', 'and', 'another'].map((word, start) => ({ word, start }))
    const box = { natural: 4, after: [], onCue: true }
    const { slots, holds } = schedule([{ ...box, cueAt: 1 }, { ...box, cueAt: 3 }], words)
    expect(slots[0]).toEqual({ index: 0, start: 1, duration: 3 })
    expect(holds).toEqual([{ at: 2, seconds: 4 + APPROACH - 3 }])
    expect(slots[1].start).toBeCloseTo(3 + holds[0].seconds)
  })
  test('finds cues by whole words, across punctuation', () => {
    const words = ['Our', 'API-first', 'server,', 'then'].map((word, start) => ({ word, start }))
    expect(cueTime('API', words)).toBe(1)
    expect(cueTime('first server', words)).toBe(1)
    expect(cueTime('serve', words)).toBe(0)
    expect(cueTime(undefined, words)).toBe(0)
  })
})

describe('engine', () => {
  async function drawing(...draw: Action[]) {
    const engine = new Engine()
    const { actions } = await engine.prepare(step(...draw))
    return { engine, actions }
  }

  test('shows nothing until the pen draws it, then draws gradually', async () => {
    const { engine, actions } = await drawing(box('a'))
    engine.tick(1)
    expect(engine.drawings.size).toBe(0)

    void engine.perform(actions[0], 1)
    const seen: number[] = []
    for (let i = 0; i < 10; i++) {
      engine.tick(0.1)
      const [only] = engine.drawings.values()
      seen.push(only.inked / only.total)
    }
    seen.forEach((share, i) => expect(share).toBeGreaterThan(seen[i - 1] ?? 0))
    expect(seen.at(-1)).toBe(1)
    expect(engine.busy).toBe(false)
  })

  test('a pause ends the stroke within 300 ms, holds, and then carries on', async () => {
    const { engine, actions } = await drawing(box('a'))
    const done = engine.perform(actions[0], 4)
    for (let i = 0; i < 30; i++) engine.tick(0.1)
    const [only] = engine.drawings.values()

    engine.pause()
    for (let i = 0; i < 18; i++) engine.tick(1 / 60)
    const held = only.inked
    const ends: number[] = []
    for (const stroke of only.parts.flatMap((p) => p.strokes)) ends.push((ends.at(-1) ?? 0) + stroke.length)
    expect(Math.min(...ends.map((end) => Math.abs(end - held)))).toBeLessThan(1e-6)
    for (let i = 0; i < 60; i++) engine.tick(1 / 60)
    expect(only.inked).toBe(held)
    expect(held).toBeLessThan(only.total)

    engine.resume()
    engine.tick(4)
    expect(await done).toBe(true)
    expect(only.inked).toBe(only.total)
  })

  test('the pen glides to its work, never jumps, and then rests clear of the diagram', async () => {
    const { engine, actions } = await drawing(box('a'), box('b'), { op: 'arrow', from: 'a', to: 'b', label: 'calls' })
    for (const action of actions) void engine.perform(action, undefined, APPROACH)
    let furthest = 0
    let last = engine.pen
    for (let i = 0; i < 60 * 20; i++) {
      engine.tick(1 / 60)
      furthest = Math.max(furthest, Math.hypot(engine.pen[0] - last[0], engine.pen[1] - last[1]))
      last = engine.pen
    }
    expect(engine.busy).toBe(false)
    expect(furthest).toBeLessThan(90)
    const { x, y, width, height } = engine.camera
    expect(engine.pen[0]).toBeGreaterThan(x + width - 100)
    expect(engine.pen[0]).toBeLessThan(x + width)
    expect(engine.pen[1]).toBeGreaterThan(y + height - 100)
  })

  test('the pen takes the colour of what it draws', async () => {
    const { engine, actions } = await drawing(box('a'), { op: 'box', id: 'd', label: 'd', kind: 'db' })
    const plain = engine.penColour
    for (const action of actions) void engine.perform(action, 1)
    engine.tick(1.5)
    expect(engine.penColour).toBe([...engine.drawings.values()].at(-1)!.colour)
    expect(engine.penColour).not.toBe(plain)
    engine.clear()
    expect(engine.penColour).toBe(plain)
  })

  test('scrolls down to a new diagram, unless the student has scrolled away', async () => {
    const engine = new Engine()
    const diagram = (title: string) =>
      step({ op: 'diagram', title }, box('a'), ...['b', 'c', 'd'].flatMap((id): Action[] => [box(id), { op: 'arrow', from: 'a', to: id }]))
    const teach = async (title: string) => {
      const { actions } = await engine.prepare(diagram(title))
      const work = actions.map((action) => engine.perform(action, 1))
      for (let i = 0; i < 60 * 12; i++) engine.tick(1 / 60)
      await Promise.all(work)
    }
    const inView = () => {
      const { bounds } = engine.diagrams.at(-1)!
      return bounds.y >= engine.camera.y && bounds.y + bounds.height <= engine.camera.y + engine.camera.height
    }
    await teach('One')
    const top = engine.camera.y
    await teach('Two')
    expect(engine.camera.y).toBeGreaterThan(top)
    expect(inView()).toBe(true)
    expect(engine.diagrams).toHaveLength(2)

    engine.scrollTo(top)
    await teach('Three')
    expect(engine.camera.y).toBe(top)
    engine.follow()
    for (let i = 0; i < 300; i++) engine.tick(1 / 60)
    expect(inView()).toBe(true)
  })

  test('marks a finished lesson in view below the drawing, and rubs out the tick with the other end of the pen', async () => {
    const { engine, actions } = await drawing(
      ...['a', 'b', 'c', 'd', 'e'].flatMap((id, i): Action[] => [box(id), ...(i ? [{ op: 'arrow' as const, from: 'a', to: id }] : [])]),
    )
    engine.resize(1200, 500)
    for (const action of actions) void engine.perform(action, 0)
    engine.tick(1)
    const diagrams = JSON.stringify(engine.diagrams)
    engine.sign()
    let furthest = 0
    let last = engine.pen
    let [coloured, rubbed] = [false, false]
    for (let i = 0; i < 60 * 7; i++) {
      engine.tick(1 / 60)
      furthest = Math.max(furthest, Math.hypot(engine.pen[0] - last[0], engine.pen[1] - last[1]))
      last = engine.pen
      const [disc, tick] = engine.seal!.drawings
      if (disc.inked > 0 && disc.inked < disc.total) {
        coloured = true
        expect(engine.penTurn).toBe(0)
      }
      if (tick.inked > 0 && tick.inked < tick.total) {
        rubbed = true
        expect(disc.inked).toBe(disc.total)
        expect(engine.penTurn).toBe(1)
      }
    }
    expect([coloured, rubbed]).toEqual([true, true])
    expect(furthest).toBeLessThan(60)
    expect(engine.seal!.drawings.every(({ inked, total }) => inked === total)).toBe(true)
    expect(engine.penTurn).toBe(0)

    const { rect } = engine.seal!
    const [{ bounds }] = engine.diagrams
    expect(rect.y).toBeGreaterThan(bounds.y + bounds.height)
    expect(rect.y + rect.height).toBeLessThan(engine.camera.y + engine.camera.height)
    // It is not part of the diagram, so it is not in the PDF either
    expect(JSON.stringify(engine.diagrams)).toBe(diagrams)

    engine.finish([])
    engine.tick(0.5)
    expect(engine.seal).toBeNull()
  })

  test('the pen flies to the bubble, round it and back without a jump, even when the view changes', async () => {
    const { engine, actions } = await drawing(box('a'), box('b'), { op: 'arrow', from: 'a', to: 'b' })
    engine.resize(1200, 500)
    const inWindow = () => [(engine.pen[0] - engine.camera.x) * engine.scale, (engine.pen[1] - engine.camera.y) * engine.scale]
    let last = inWindow()
    let [furthest, resized, size] = [0, 0, engine.penSize]
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 60; i++) {
        engine.tick(1 / 60)
        const now = inWindow()
        furthest = Math.max(furthest, Math.hypot(now[0] - last[0], now[1] - last[1]))
        resized = Math.max(resized, Math.abs(engine.penSize - size))
        ;[last, size] = [now, engine.penSize]
      }
    }
    run(3)
    const rest = inWindow()
    engine.waiting = true
    run(0.3)
    expect(engine.bubble).toBe(0)
    expect(inWindow()).toEqual(rest)
    run(2)
    expect([engine.bubble, engine.aloft]).toEqual([1, 1])
    expect(engine.round).toBeGreaterThan(0)
    expect(last[1]).toBeLessThan(80)

    // Cleared in the middle of it, and then not waiting any more
    engine.clear()
    run(0.2)
    engine.waiting = false
    run(3)
    expect([engine.bubble, engine.aloft]).toEqual([0, 0])
    expect(Math.hypot(last[0] - rest[0], last[1] - rest[1])).toBeLessThan(1)

    // Called away in the middle of the flight, straight to work
    engine.waiting = true
    run(0.7)
    engine.waiting = false
    const again = await engine.prepare(step(box('a')))
    for (const action of again.actions) void engine.perform(action, 1, engine.reach)
    run(3)
    expect(engine.aloft).toBe(0)
    expect(actions).toHaveLength(3)
    expect(furthest).toBeLessThan(45)
    expect(resized).toBeLessThan(0.05)
  })

  test('the pen stays where it is for those who want no movement', () => {
    const engine = new Engine()
    const { pen } = engine
    engine.calm = engine.waiting = true
    for (let i = 0; i < 120; i++) engine.tick(1 / 60)
    expect(engine.bubble).toBe(1)
    expect(engine.aloft).toBe(0)
    expect(engine.pen).toEqual(pen)
  })

  test('an empty board is not marked', () => {
    const engine = new Engine()
    engine.sign()
    expect(engine.seal).toBeNull()
  })

  test('clearing the board drops queued work', async () => {
    const { engine, actions } = await drawing(box('a'), box('b'))
    const work = actions.map((a) => engine.perform(a, 1))
    engine.tick(0.5)
    engine.clear()
    expect(await Promise.all(work)).toEqual([false, false])
    expect(engine.drawings.size).toBe(0)
    engine.tick(1)
    expect((await engine.prepare(step(box('a')))).skipped).toEqual([])
  })
})
