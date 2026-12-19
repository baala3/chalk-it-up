/** Text as single pen strokes, from the EMS Tech font (SIL Open Font License). */

import fontSvg from './EMSTech.svg?raw'
import type { Point } from './geometry'
import { makeStroke, seededRandom, type Stroke } from './ink'

interface Glyph {
  strokes: Point[][]
  advance: number
}

const UNITS_PER_EM = 1000
const ASCENT = 800
const LINE_HEIGHT = 1.25

function parseGlyphPath(d: string): Point[][] {
  const strokes: Point[][] = []
  const numbers = (text: string) => text.trim().split(/[\s,]+/).map(Number)
  for (const [, command, args] of d.matchAll(/([MLC])([^MLC]*)/g)) {
    const n = numbers(args)
    if (command === 'M') strokes.push([[n[0], n[1]]])
    else if (command === 'L') strokes[strokes.length - 1].push([n[0], n[1]])
    else {
      const stroke = strokes[strokes.length - 1]
      const [x0, y0] = stroke[stroke.length - 1]
      for (let i = 1; i <= 6; i++) {
        const t = i / 6
        const u = 1 - t
        stroke.push([
          u ** 3 * x0 + 3 * u * u * t * n[0] + 3 * u * t * t * n[2] + t ** 3 * n[4],
          u ** 3 * y0 + 3 * u * u * t * n[1] + 3 * u * t * t * n[3] + t ** 3 * n[5],
        ])
      }
    }
  }
  return strokes
}

function parseFont(svg: string): Map<string, Glyph> {
  const glyphs = new Map<string, Glyph>()
  const attribute = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  for (const [tag] of svg.matchAll(/<glyph\s[^>]*>/g)) {
    const char = attribute(tag, 'unicode')
      ?.replace(/&#x([0-9a-f]+);/i, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&(\w+);/, (whole, name) => entities[name] ?? whole)
    if (char) {
      glyphs.set(char, {
        strokes: parseGlyphPath(attribute(tag, 'd') ?? ''),
        advance: Number(attribute(tag, 'horiz-adv-x') ?? 378),
      })
    }
  }
  return glyphs
}

const FONT = parseFont(fontSvg)

// The font leaves so little room after these that the next letter sits on them
for (const mark of '.,') {
  const { strokes } = FONT.get(mark)!
  FONT.set(mark, { strokes, advance: 270 })
}

const SUBSTITUTES: Record<string, string> = {
  '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"',
  '\u2013': '-', '\u2014': '-', '\u2026': '...', '\u2192': '->', '\u2190': '<-',
  '\u00d7': 'x', '\u2248': '~', '\u2264': '<=', '\u2265': '>=',
}

/** Replace what the font cannot draw: first a lookalike, then the bare letter, then "?". */
export function writable(text: string): string {
  return [...text]
    .map((char) => {
      if (FONT.has(char)) return char
      if (char in SUBSTITUTES) return SUBSTITUTES[char]
      const bare = char.normalize('NFKD').replace(/\p{M}/gu, '')
      return [...bare].every((c) => FONT.has(c)) ? bare : '?'
    })
    .join('')
}

const textWidth = (text: string) =>
  [...text].reduce((sum, char) => sum + FONT.get(char)!.advance, 0) / UNITS_PER_EM

export interface Handwriting {
  strokes: Stroke[]
  width: number
  height: number
}

/** Break text into lines no wider than `maxWidth` ems, splitting words only if one is too long. */
function wrap(text: string, maxWidth: number): string[] {
  const lines: string[] = []
  let line = ''
  for (let word of text.split(/\s+/).filter(Boolean)) {
    if (line && textWidth(`${line} ${word}`) > maxWidth) {
      lines.push(line)
      line = ''
    }
    while (textWidth(word) > maxWidth) {
      let fits = word.length - 1
      while (fits > 1 && textWidth(word.slice(0, fits)) > maxWidth) fits--
      lines.push(word.slice(0, fits))
      word = word.slice(fits)
    }
    line = line ? `${line} ${word}` : word
  }
  return line ? [...lines, line] : lines
}

/** The same number of lines as `wrap`, but even, with no word left alone at the end. */
function balance(text: string, maxWidth: number): string[] {
  let best = wrap(text, maxWidth)
  const { length } = best
  if (length < 2) return best
  for (let width = maxWidth - 0.25; width > 0; width -= 0.25) {
    const tighter = wrap(text, width)
    // Narrower than its longest word, a line would have to split it
    if (tighter.length > length || text.split(/\s+/).some((word) => textWidth(word) > width)) break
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
  const scale = size / UNITS_PER_EM
  const indent = bullet ? size * 0.8 : 0
  const lines = balance(writable(text), (maxWidth - indent) / size)
  const widths = lines.map((line) => textWidth(line) * size)
  const width = indent + Math.max(0, ...widths)

  const strokes: Stroke[] = bullet ? [dot(size * 0.26, size * 0.52, size * 0.11)] : []
  lines.forEach((line, row) => {
    let x = centred ? (width - widths[row]) / 2 : indent
    const baseline = row * size * LINE_HEIGHT + ASCENT * scale
    for (const char of line) {
      const glyph = FONT.get(char)!
      // Each letter sits and leans a little differently, as handwriting does
      const rise = jitter(size * 0.05)
      const lean = jitter(0.06)
      const grow = 1 + jitter(0.06)
      for (const points of glyph.strokes) {
        const placed = points.map(
          ([px, py]): Point => [
            x + (px + py * lean) * scale * grow,
            baseline + rise - py * scale * grow,
          ],
        )
        const stroke = makeStroke(placed, size * 0.105)
        // The font's full stops are flicks too short to see: 3.5 would read as 35
        const speck = stroke.length < size * 0.05
        strokes.push(speck ? dot(placed[0][0], placed[0][1], size * 0.045) : stroke)
      }
      x += glyph.advance * scale
    }
  })
  return { strokes, width, height: ((lines.length - 1) * LINE_HEIGHT + 1) * size }
}
