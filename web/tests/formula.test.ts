import { describe, expect, test } from 'vitest'

import { formula, type Shape } from '../src/board/formula'
import { write } from '../src/board/handwriting'
import { piecesOf } from '../src/markup'

const formulas = (label: string) => piecesOf(label).flatMap((p) => (p.formula ? [p.text] : []))
const plain = (label: string) => piecesOf(label).flatMap((p) => (p.formula ? [] : [p.text])).join('')

describe('finding formulas', () => {
  test('in each way they can be marked', () => {
    expect(formulas('a $x^2$, $$y$$ \\(z\\) and \\[w\\]')).toEqual(['x^2', 'y', 'z', 'w'])
  })
  test.each(['$5 or $10', '$5/$10', 'US$ and A$', 'only $x', '\\$x and y\\$', '$HOME and $PATH'])('leaves %s alone', (label) => {
    expect(formulas(label)).toEqual([])
    expect(plain(label)).toBe(label.replaceAll('\\$', '$'))
  })
})

/** The height of the middle of each thing written, in order. */
const heights = ({ marks }: Shape) =>
  marks.map(({ y, strokes }) => {
    const ys = strokes.flat().map((p) => y + p[1])
    return (Math.min(...ys) + Math.max(...ys)) / 2
  })
const shapeOf = (latex: string) => formula(latex)!

describe('formulas', () => {
  test('a fraction has its line between top and bottom', () => {
    const [top, line, bottom] = heights(shapeOf('\\frac{a}{b}'))
    expect(top).toBeGreaterThan(line)
    expect(line).toBeGreaterThan(bottom)
  })
  test('an index goes down and a power goes up, both smaller', () => {
    const shape = shapeOf('x_i^n')
    const [x, i, n] = heights(shape)
    expect(i).toBeLessThan(x)
    expect(n).toBeGreaterThan(x)
    expect(shape.marks[1].scale).toBeLessThan(shape.marks[0].scale)
  })
  test('the limits of a sum go below and above it', () => {
    const [sum, below, above] = heights(shapeOf('\\sum_a^b'))
    expect(below).toBeLessThan(sum)
    expect(above).toBeGreaterThan(sum)
  })
  test('brackets and roots grow with what they hold', () => {
    const tall = shapeOf('\\frac{a}{b}')
    for (const latex of ['\\left(\\frac{a}{b}\\right)', '\\sqrt{\\frac{a}{b}}', '\\begin{pmatrix} a \\\\ b \\\\ c \\end{pmatrix}']) {
      expect(shapeOf(latex).ascent).toBeGreaterThan(tall.ascent)
    }
  })
  test('a minus sign is closer than a minus between two things', () => {
    expect(shapeOf('-a').width + shapeOf('b').width).toBeLessThan(shapeOf('b-a').width)
  })
  test.each([
    '\\vec{E}\\hat{x}\\bar{y}\\overline{AB}\\widehat{ABC}',
    '\\underbrace{a+b}_{n}\\overbrace{c}^{2}',
    '\\begin{cases} x & x \\ge 0 \\\\ -x & x < 0 \\end{cases}',
    '\\begin{aligned} y &= x \\\\ &= 2 \\end{aligned}',
    'A \\xrightarrow{k} B \\pmod n',
    '\\mathbb{R} \\mathbf{v} \\mathcal{L} \\text{if } \\boxed{y} \\cancel{z}',
    '\\left. \\frac{df}{dx} \\right|_{x=0} \\iint \\oint',
    '',
  ])('can write %s', (latex) => {
    const { marks, width, ascent, descent } = shapeOf(latex)
    for (const value of [width, ascent, descent, ...marks.flatMap((m) => [m.x, m.y, m.pen, ...m.strokes.flat(2)])]) {
      expect(value).toSatisfy(Number.isFinite)
    }
  })
})

describe('formulas in text', () => {
  const at = { size: 20, maxWidth: 200, seed: 1 }
  test('stay inside the space they are given', () => {
    const { strokes, width, height } = write('Mean $\\frac{\\sum_i x_i}{\\sqrt{n}}$, or so', at)
    for (const [x, y] of strokes.flatMap((s) => s.points)) {
      expect(x).toBeGreaterThan(-3)
      expect(x).toBeLessThan(width + 3)
      expect(y).toBeGreaterThan(-3)
      expect(y).toBeLessThan(height + 3)
    }
  })
  test('get smaller if they are too wide', () => {
    expect(write('$a+b+c+d+e+f+g+h+i+j+k+l+m+n+o+p+q+r$', at).width).toBeLessThanOrEqual(200 * 1.6 + 1)
  })
  test('are written out as they are if they cannot be read', () => {
    expect(write('$\\frac{1$', at)).toEqual(write('\\frac{1', at))
  })
})
