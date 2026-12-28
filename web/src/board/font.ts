/** Letters as single pen strokes, from the EMS Tech font (SIL Open Font License), with symbols added. */

import fontSvg from './EMSTech.svg?raw'
import type { Point } from './geometry'
import { ALIKE, SYMBOLS } from './symbols'

export interface Glyph {
  strokes: Point[][]
  advance: number
}

export const UNITS_PER_EM = 1000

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

export const FONT = parseFont(fontSvg)

// The font leaves so little room after these that the next letter sits on them
for (const mark of '.,') {
  const { strokes } = FONT.get(mark)!
  FONT.set(mark, { strokes, advance: 270 })
}

/** Room left of a letter, and what is added to its width for the next one, as in the font. */
export const BEARING = 100
const SPACING = 70

const translated = (strokes: Point[][], dx: number, dy = 0, scale = 1) =>
  strokes.map((stroke) => stroke.map(([x, y]): Point => [x * scale + dx, y * scale + dy]))

// The font's own ±, × and · go too: they are out of place, or look like a letter
for (const [char, path] of Object.entries(SYMBOLS)) {
  const strokes = parseGlyphPath(path)
  const xs = strokes.flat().map(([x]) => x)
  const left = Math.min(...xs)
  FONT.set(char, {
    strokes: translated(strokes, BEARING - left),
    advance: Math.max(...xs) - left + SPACING,
  })
}
for (const [char, like] of Object.entries(ALIKE)) FONT.set(char, FONT.get(like)!)

// Struck through, as in \u2284, wherever Unicode has a character for that
for (const [char, { strokes, advance }] of [...FONT]) {
  const not = `${char}\u0338`.normalize('NFC')
  if ([...not].length > 1 || FONT.has(not)) continue
  const middle = BEARING + (advance - SPACING) / 2
  FONT.set(not, { strokes: [...strokes, [[middle + 110, 560], [middle - 110, -30]]], advance })
}

/** A letter with a second line beside its first, as sets of numbers are written on a blackboard. */
export function doubled({ strokes, advance }: Glyph): Glyph {
  const x = Math.min(...strokes.flat().map((point) => point[0])) + 130
  return { strokes: [...strokes, [[x, 600], [x, 70]]], advance: advance + 90 }
}
for (const char of '\u2102\u210d\u2115\u2119\u211a\u211d\u2124\u{1d53c}') {
  FONT.set(char, doubled(FONT.get(char.normalize('NFKD'))!))
}

const RAISED = { scale: 0.6, up: 330 }
const LOWERED = { scale: 0.6, up: -130 }
/** Small letters, so that 2ⁿ does not read as 2n. */
for (const [small, normal, { scale, up }] of [
  ['⁰⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ', '0456789+-=()ni', RAISED],
  ['₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ', '0123456789+-=()aehijklmnoprstuvx', LOWERED],
] as const) {
  const from = [...normal]
  for (const [i, char] of [...small].entries()) {
    const { strokes, advance } = FONT.get(from[i])!
    FONT.set(char, { strokes: translated(strokes, BEARING * (1 - scale), up, scale), advance: advance * scale })
  }
}

const SUBSTITUTES: Record<string, string> = {
  '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"',
  '\u2013': '-', '\u2014': '-',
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
