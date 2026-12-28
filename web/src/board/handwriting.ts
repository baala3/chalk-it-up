/** Text and formulas as pen strokes. */

import { type Piece, piecesOf } from '../markup'
import { FONT, UNITS_PER_EM, writable } from './font'
import { formula, type Mark } from './formula'
import type { Point } from './geometry'
import { makeStroke, seededRandom, type Stroke } from './ink'

/** What a line of text takes up above and below its baseline, in ems. A formula can need more. */
const ASCENT = 0.8
const DESCENT = 0.2
const LINE_GAP = 0.25
/** How much wider than the text round it a formula may be, before it has to be written smaller. */
const FORMULA_ROOM = 1.6

/** A run of letters or a formula, which no line can break. All in ems. */
interface Run {
  text?: string
  marks: Mark[]
  width: number
  ascent: number
  descent: number
}
/** Runs with no space between them, such as a formula and the comma after it. */
type Word = Run[]

export interface Handwriting {
  strokes: Stroke[]
  width: number
  height: number
}

const widthOf = (word: Word) => word.reduce((sum, { width }) => sum + width, 0)
const SPACE = FONT.get(' ')!.advance / UNITS_PER_EM
const lineWidth = (line: Word[]) => line.reduce((sum, word) => sum + widthOf(word), SPACE * (line.length - 1))

function letters(text: string): Run {
  let x = 0
  const marks = [...text].map((char): Mark => {
    const { strokes, advance } = FONT.get(char)!
    const mark = {
      x,
      y: 0,
      strokes: strokes.map((stroke) => stroke.map(([px, py]): Point => [px / UNITS_PER_EM, py / UNITS_PER_EM])),
      scale: 1,
      pen: 1,
    }
    x += advance / UNITS_PER_EM
    return mark
  })
  return { text, marks, width: x, ascent: ASCENT, descent: DESCENT }
}

/** A formula, no wider than `maxWidth`. Null if it cannot be read. */
function formulaRun(latex: string, maxWidth: number): Run | null {
  const shape = formula(latex)
  if (!shape) return null
  const { marks, width, ascent, descent } = shape
  const by = Math.min(1, maxWidth / width)
  return {
    marks: marks.map((mark) => ({
      ...mark,
      x: mark.x * by,
      y: mark.y * by,
      strokes: mark.strokes.map((stroke) => stroke.map(([x, y]): Point => [x * by, y * by])),
      scale: mark.scale * by,
      pen: mark.pen * Math.sqrt(by),
    })),
    width: width * by,
    ascent: Math.max(ASCENT, ascent * by),
    descent: Math.max(DESCENT, descent * by),
  }
}

function wordsOf(label: string, maxWidth: number): Word[] {
  const words: Word[] = []
  let joined = false
  const add = (run: Run) => {
    if (joined) words[words.length - 1].push(run)
    else words.push([run])
    joined = true
  }
  const write = ({ text, formula: isFormula }: Piece) => {
    const run = isFormula && formulaRun(text, maxWidth * FORMULA_ROOM)
    if (run) return add(run)
    // LaTeX with a mistake in it is still better than nothing
    for (const part of writable(text).split(/(\s+)/)) {
      if (!part.trim()) joined &&= part === ''
      else add(letters(part))
    }
  }
  piecesOf(label).forEach(write)
  return words
}

/** Break text into lines no wider than `maxWidth` ems, splitting words only if one is too long. */
function wrap(words: Word[], maxWidth: number): Word[][] {
  const lines: Word[][] = []
  let line: Word[] = []
  for (let word of words) {
    if (line.length > 0 && lineWidth([...line, word]) > maxWidth) {
      lines.push(line)
      line = []
    }
    while (word.length === 1 && word[0].text && widthOf(word) > maxWidth) {
      const { text } = word[0]
      let fits = text.length - 1
      while (fits > 1 && letters(text.slice(0, fits)).width > maxWidth) fits--
      if (fits < 1) break
      lines.push([[letters(text.slice(0, fits))]])
      word = [letters(text.slice(fits))]
    }
    line.push(word)
  }
  return line.length > 0 ? [...lines, line] : lines
}

/** The same number of lines as `wrap`, but even, with no word left alone at the end. */
function balance(words: Word[], maxWidth: number): Word[][] {
  let best = wrap(words, maxWidth)
  const { length } = best
  if (length < 2) return best
  for (let width = maxWidth - 0.25; width > 0; width -= 0.25) {
    const tighter = wrap(words, width)
    // Narrower than its longest word, a line would have to split it
    if (tighter.length > length || words.some((word) => widthOf(word) > width)) break
    best = tighter
  }
  return best
}

/** A small spiral, the way a pen fills in a dot. */
function dot(x: number, y: number, radius: number): Stroke {
  const points = Array.from({ length: 25 }, (_, i): Point => {
    const [turn, r] = [(i / 24) * 4 * Math.PI, (i / 24) * radius]
    return [x + r * Math.cos(turn), y + r * Math.sin(turn)]
  })
  return makeStroke(points, radius * 2)
}

export function write(
  text: string,
  { size, maxWidth, seed, centred = false, bullet = false }: {
    size: number
    maxWidth: number
    seed: number
    centred?: boolean
    /** Start with a dot, and keep every line clear of it. */
    bullet?: boolean
  },
): Handwriting {
  const random = seededRandom(seed)
  const jitter = (by: number) => (random() - 0.5) * by
  const indent = bullet ? size * 0.8 : 0
  const room = (maxWidth - indent) / size
  const lines = balance(wordsOf(text, room), room)
  const widths = lines.map((line) => lineWidth(line) * size)
  const width = indent + Math.max(0, ...widths)

  const strokes: Stroke[] = []
  const put = ({ strokes: drawn, scale, pen, steady }: Mark, x: number, baseline: number) => {
    // Each letter sits and leans a little differently, as handwriting does
    const rise = steady ? 0 : jitter(size * scale * 0.05)
    const lean = steady ? 0 : jitter(0.06)
    const grow = steady ? 1 : 1 + jitter(0.06)
    for (const points of drawn) {
      const placed = points.map(
        ([px, py]): Point => [x + (px + py * lean) * size * grow, baseline + rise - py * size * grow],
      )
      const stroke = makeStroke(placed, size * pen * 0.105)
      // The font's full stops are flicks too short to see: 3.5 would read as 35
      const speck = stroke.length < size * scale * 0.05
      strokes.push(speck ? dot(placed[0][0], placed[0][1], size * pen * 0.045) : stroke)
    }
  }
  let top = 0
  lines.forEach((line, row) => {
    const runs = line.flat()
    const baseline = top + Math.max(ASCENT, ...runs.map(({ ascent }) => ascent)) * size
    if (bullet && row === 0) strokes.push(dot(size * 0.26, baseline - size * 0.28, size * 0.11))
    let x = centred ? (width - widths[row]) / 2 : indent
    for (const word of line) {
      for (const run of word) {
        for (const mark of run.marks) put(mark, x + mark.x * size, baseline - mark.y * size)
        x += run.width * size
      }
      x += SPACE * size
    }
    top = baseline + (Math.max(DESCENT, ...runs.map(({ descent }) => descent)) + LINE_GAP) * size
  })
  return { strokes, width, height: Math.max(size, top - LINE_GAP * size) }
}
