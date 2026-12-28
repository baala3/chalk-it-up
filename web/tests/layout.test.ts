import { expect, test } from 'vitest'

import { inflate, type Rect } from '../src/board/geometry'
import { Engine } from '../src/board/engine'
import { layOut, type Layout, shift } from '../src/board/layout'
import { BoardModel } from '../src/board/model'
import type { Step } from '../src/board/script'
import { LESSONS, randomLesson } from './helpers'

/** Every diagram of a board, far enough apart to be checked together. */
async function place(model: BoardModel): Promise<Layout> {
  const all: Layout = new Map()
  for (const [i, section] of model.sections.entries()) {
    const layout = await layOut([...section.values()])
    shift(layout, 0, i * 10_000)
    for (const [uid, placed] of layout) all.set(uid, placed)
  }
  return all
}

const overlap = (a: Rect, b: Rect, slack = 1) =>
  a.x + slack < b.x + b.width &&
  b.x + slack < a.x + a.width &&
  a.y + slack < b.y + b.height &&
  b.y + slack < a.y + a.height

/** Everything wrong with a layout, in words. */
function problems(model: BoardModel, layout: Layout): string[] {
  const found: string[] = []
  const solid: { name: string; uid: number; rect: Rect }[] = []
  for (const e of model.elements.values()) {
    const placed = layout.get(e.uid)
    if (!placed) {
      found.push(`${e.type} ${e.uid} was not placed`)
    } else if (e.type === 'box') {
      solid.push({ name: `box "${e.label}"`, uid: e.uid, rect: placed.rect })
      const { text, rect } = placed
      if (text!.x < rect.x + 6 || text!.x + text!.width > rect.x + rect.width - 6) {
        found.push(`"${e.label}" is wider than its box`)
      }
    } else if (e.type === 'title') solid.push({ name: `title "${e.text}"`, uid: e.uid, rect: placed.rect })
    else if (e.type === 'note') solid.push({ name: `note "${e.text}"`, uid: e.uid, rect: placed.rect })
    else if (placed.text && (e.type === 'group' || e.type === 'arrow')) {
      solid.push({ name: `${e.type} label "${e.label}"`, uid: e.uid, rect: placed.text })
    }
  }
  solid.forEach((a, i) => {
    for (const b of solid.slice(i + 1)) if (overlap(a.rect, b.rect)) found.push(`${a.name} overlaps ${b.name}`)
  })
  for (const a of solid) {
    if (!a.name.startsWith('box')) continue
    for (const b of solid) {
      if (a !== b && overlap(inflate(a.rect, 17), b.rect)) found.push(`no room to circle ${a.name} beside ${b.name}`)
    }
  }
  for (const e of model.elements.values()) {
    if (e.type !== 'arrow') continue
    const route = layout.get(e.uid)!.route!
    for (let i = 1; i < route.length; i++) {
      const [[x1, y1], [x2, y2]] = [route[i - 1], route[i]]
      const line = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
      for (const s of solid) {
        // Slack would hide a line with no thickness, so pad it instead
        const padded = { x: line.x - 1, y: line.y - 1, width: line.width + 2, height: line.height + 2 }
        if (overlap(padded, s.rect, 2)) found.push(`arrow ${e.from}->${e.to} crosses ${s.name}`)
      }
    }
  }
  for (const group of model.elements.values()) {
    if (group.type !== 'group') continue
    const inside = new Set([...model.elements.keys()].filter((uid) => {
      for (let up = model.parentOf(uid); up; up = model.parentOf(up.uid)) if (up === group) return true
      const e = model.elements.get(uid)!
      if (e.type !== 'note') return false
      if (e.near === group.uid) return true
      for (let up = model.parentOf(e.near); up; up = model.parentOf(up.uid)) if (up === group) return true
      return false
    }))
    for (const e of model.elements.values()) {
      if ((e.type !== 'box' && e.type !== 'note') || inside.has(e.uid)) continue
      if (overlap(layout.get(group.uid)!.rect, layout.get(e.uid)!.rect)) {
        found.push(`group "${group.label}" covers ${e.type} ${e.uid}`)
      }
    }
  }
  return found
}

async function check(steps: Step[]) {
  const model = new BoardModel()
  for (const [i, step] of steps.entries()) {
    const { actions } = model.prepare(step)
    expect(problems(model, await place(model)), `step ${i + 1}`).toEqual([])
    const erased = actions.flatMap((a) => (a.type === 'erase' ? [a.uid] : []))
    if (erased.length > 0) {
      for (const uid of erased) model.remove(model.attachedTo(uid))
      expect(problems(model, await place(model)), `step ${i + 1}, after erasing`).toEqual([])
    }
  }
}

test('points go beside a box, or under it once arrows leave that side', async () => {
  const model = new BoardModel()
  model.prepare({ say: '.', draw: [
    { op: 'box', id: 'a', label: 'A' }, { op: 'note', text: 'one', near: 'a' }, { op: 'note', text: 'two', near: 'a' },
  ] })
  const [a, one, two] = [...model.elements.keys()]
  const beside = await place(model)
  const right = (r: Rect) => r.x + r.width
  expect(beside.get(one)!.rect.x).toBeGreaterThan(right(beside.get(a)!.rect))
  expect(beside.get(two)!.rect.x).toBe(beside.get(one)!.rect.x)

  model.prepare({ say: '.', draw: [{ op: 'box', id: 'b', label: 'B' }, { op: 'arrow', from: 'a', to: 'b' }] })
  const under = await place(model)
  const box = under.get(a)!.rect
  expect(under.get(one)!.rect.y).toBeGreaterThan(box.y + box.height)
})

test('nothing overlaps in a lesson with formulas', () =>
  check([
    { say: '.', draw: [
      { op: 'diagram', title: 'Roots of $ax^2 + bx + c$' },
      { op: 'box', id: 'a', label: '$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$', kind: 'db' },
      { op: 'note', text: 'Two roots if $b^2 > 4ac$', near: 'a' },
      { op: 'note', text: '$\\sum_{i=1}^{n} \\frac{x_i}{n}$', near: 'a' },
    ] },
    { say: '.', draw: [
      { op: 'box', id: 'b', label: 'Matrix $\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$', kind: 'queue' },
      { op: 'arrow', from: 'a', to: 'b', label: '$\\int_0^1 f(x)\\,dx$' },
      { op: 'group', id: 'g', label: 'In $\\mathbb{R}^2$', members: ['b'] },
    ] },
  ]))

test.each(LESSONS)('nothing overlaps at any step of %s', (_, steps) => check(steps))

test.each(Array.from({ length: 40 }, (_, i) => i + 1))('nothing overlaps in made-up lesson %i', (seed) =>
  check(randomLesson(seed)),
)

test.each(LESSONS)('jumping into %s gives the same board as watching it', async (_, steps) => {
  const board = (engine: Engine) =>
    [...engine.drawings.values()]
      .sort((a, b) => a.uid - b.uid)
      .map(({ uid, inked, total, parts }) => [uid, inked === total, parts.map(({ x, y }) => [x, y])])
  const watched = new Engine()
  const at = Math.ceil(steps.length / 2)
  for (const [i, step] of steps.slice(0, at).entries()) {
    const { actions } = await watched.prepare(step, steps.slice(i + 1))
    const work = actions.map((action) => watched.perform(action))
    watched.tick(1000)
    await Promise.all(work)
  }
  const jumped = new Engine()
  await jumped.jump(steps.slice(0, at), steps.slice(at))
  expect(board(jumped)).toEqual(board(watched))
  const before = board(jumped)
  await jumped.prepare(steps[at], steps.slice(at + 1))
  jumped.tick(5)
  expect(board(jumped)).toEqual(before)
})

test.each(LESSONS)('nothing moves once it is drawn in %s', async (_, steps) => {
  const engine = new Engine()
  const places = () => new Map([...engine.drawings.values()].map((d) => [d.uid, d.parts.map(({ x, y, strokes }) => [x, y, strokes[0].points])]))
  for (const [i, step] of steps.entries()) {
    const before = places()
    const { actions } = await engine.prepare(step, steps.slice(i + 1))
    engine.tick(5)
    const after = places()
    for (const [uid, was] of before) expect(after.get(uid)).toEqual(was)
    const work = actions.map((action) => engine.perform(action))
    engine.tick(1000)
    await Promise.all(work)
  }
})
