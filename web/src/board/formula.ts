/** Lays out LaTeX for the pen. KaTeX reads it into MathML, and each part of that is placed here. */

import katex from 'katex'

import { BEARING, doubled, FONT, UNITS_PER_EM, writable } from './font'
import type { Point } from './geometry'

/** Something the pen writes in one go, such as a letter. In ems, up from its own origin. */
export interface Mark {
  x: number
  y: number
  strokes: Point[][]
  /** The size of its letters, and the thickness of its lines, compared with ordinary text. */
  scale: number
  pen: number
  /** A line that has to meet others, and so cannot lean or shift as a letter does. */
  steady?: boolean
}

/** Marks in the order they are written, with the space they take up around the start of the baseline. */
export interface Shape {
  marks: Mark[]
  width: number
  ascent: number
  descent: number
}

interface Node {
  tag: string
  attributes: Record<string, string>
  children: Node[]
  text: string
}

interface Style {
  /** 0 for normal size, 1 for an index, 2 for an index of an index. */
  level: number
  /** Whether there is room to write limits above and below a sum. */
  display: boolean
  bold?: boolean
}

const SCALES = [1, 0.7, 0.56]
/** Height of a minus sign or the line of a fraction. */
const AXIS = 0.26
/** Taken off the room left of a letter, so that it is the same on both sides. */
const SIDE = BEARING / UNITS_PER_EM / 2
/** Added to a letter's width: in a formula each one stands for itself, so they are not run together. */
const APART = 0.03
/** The same, for an upright line, which is all edge. */
const LINE_APART = 0.12
const BIG_OPERATOR = 1.35

const chars = (text: string) => new Set(text)
const BINARY = chars('+\u2212-±∓×÷·⋅∗*⋆∘•⊕⊖⊗⊙∪∩∧∨∖⋄')
const RELATION = chars(
  '=<>≤≥≪≫≲≳≺≻≠≡≈∼≃≅≐≜≔∝∈∉∋∌⊂⊃⊆⊇⊄⊅⊈⊉→←↔⟶⟵⟷⇒⇐⇔⟹⟸⟺↦⇌⊢⊨⊥∥∣:≁≄≇≉≢≮≯≰≱⊬⊭∤∦',
)
const LARGE = chars('∑∏∐⋃⋂⋁⋀⨁⨂⨀')
const INTEGRALS = chars('∫∬∭∮')
const OPEN = chars('([{⟨⌊⌈')
const CLOSE = chars(')]}⟩⌋⌉!')
const APPLY = '\u2061'

const cache = new Map<string, Shape | null>()

/** A formula's shape, or null if it is not LaTeX that can be read. */
export function formula(latex: string): Shape | null {
  let shape = cache.get(latex)
  if (shape === undefined) {
    try {
      const mathml = katex.renderToString(latex, { output: 'mathml', displayMode: true, strict: 'ignore' })
      shape = layOut(parse(mathml), { level: 0, display: true })
    } catch {
      shape = null
    }
    cache.set(latex, shape)
  }
  return shape
}

/** KaTeX writes well-formed XML, and there is no DOM to read it with outside a browser. */
function parse(xml: string): Node {
  const root: Node = { tag: 'mrow', attributes: {}, children: [], text: '' }
  const open = [root]
  for (const [, closing, tag, attributes, empty, text] of xml.matchAll(
    /<(\/?)([\w-]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g,
  )) {
    const parent = open[open.length - 1]
    if (text !== undefined) parent.text += decoded(text)
    else if (closing) open.pop()
    else {
      const node: Node = { tag, attributes: {}, children: [], text: '' }
      for (const [, name, value] of attributes.matchAll(/([\w:-]+)="([^"]*)"/g)) node.attributes[name] = decoded(value)
      parent.children.push(node)
      if (!empty) open.push(node)
    }
  }
  return root
}

function decoded(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return text.replace(/&(?:#x([0-9a-f]+)|(\w+));/gi, (_, hex, name) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : named[name],
  )
}

// Shapes

const EMPTY: Shape = { marks: [], width: 0, ascent: 0, descent: 0 }

const moved = ({ marks }: Shape, dx: number, dy = 0): Mark[] =>
  marks.map((mark) => ({ ...mark, x: mark.x + dx, y: mark.y + dy }))

/** Lines drawn with a steady hand. */
const lines = (strokes: Point[][], scale: number): Mark => ({
  x: 0,
  y: 0,
  strokes,
  scale,
  pen: Math.sqrt(scale),
  steady: true,
})

/** Shapes placed around the same origin. They are drawn in this order. */
function together(parts: { shape: Shape; x: number; y?: number }[], width?: number): Shape {
  return {
    marks: parts.flatMap(({ shape, x, y }) => moved(shape, x, y)),
    width: width ?? Math.max(0, ...parts.map(({ shape, x }) => x + shape.width)),
    ascent: Math.max(...parts.map(({ shape, y = 0 }) => shape.ascent + y)),
    descent: Math.max(...parts.map(({ shape, y = 0 }) => shape.descent - y)),
  }
}

/** One character, as tall as asked or its usual size. */
function letter(char: string, { level, bold }: Style, grow = 1, variant = ''): Shape {
  const scale = SCALES[level] * grow
  const plain = FONT.get(char)!
  const glyph = variant === 'double-struck' ? doubled(plain) : plain
  const apart = '|∣∥!'.includes(char) ? LINE_APART : APART
  const strokes = glyph.strokes.map((stroke) =>
    stroke.map(([x, y]): Point => [(x / UNITS_PER_EM - SIDE + apart / 2) * scale, (y / UNITS_PER_EM) * scale]),
  )
  const heights = strokes.flat().map(([, y]) => y)
  const heavy = bold || variant.startsWith('bold') ? 1.5 : 1
  return {
    marks: strokes.length > 0 ? [{ x: 0, y: 0, strokes, scale, pen: Math.sqrt(scale) * heavy }] : [],
    width: (glyph.advance / UNITS_PER_EM + apart) * scale,
    ascent: Math.max(0, ...heights),
    descent: Math.max(0, ...heights.map((y) => -y)),
  }
}

function word(text: string, style: Style, variant?: string): Shape {
  let x = 0
  const parts = [...writable(text)].map((char) => {
    const shape = letter(char, style, 1, variant)
    const part = { shape, x }
    x += shape.width
    return part
  })
  return parts.length > 0 ? together(parts, x) : EMPTY
}

const centredOnAxis = (shape: Shape, axis: number): Shape =>
  together([{ shape, x: 0, y: axis - (shape.ascent - shape.descent) / 2 }])

/** A bracket stretched to reach this far above and below the axis. */
function bracket(char: string, reach: number, style: Style): Shape {
  const scale = SCALES[style.level]
  const usual = letter(char, style)
  const height = usual.ascent + usual.descent
  if (reach * 2 <= height * 1.1) return usual
  const axis = AXIS * scale
  const [wider, taller] = [Math.min(1.5, Math.sqrt((reach * 2) / height)), (reach * 2) / height]
  const strokes = usual.marks.flatMap((mark) =>
    mark.strokes.map((stroke) =>
      stroke.map(([x, y]): Point => [x * wider, axis - reach + (y + usual.descent) * taller]),
    ),
  )
  return {
    marks: [lines(strokes, scale)],
    width: usual.width * wider,
    ascent: axis + reach,
    descent: reach - axis,
  }
}

// Rows and the space between their parts

type Kind = 'ordinary' | 'binary' | 'relation' | 'operator' | 'open' | 'close' | 'comma' | 'space' | 'nothing'

/** The part of a node that decides how much space goes round it: the = of a stacked =. */
function core(node: Node): Node {
  const wraps = ['msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover'].includes(node.tag)
  const alone = ['mstyle', 'mrow', 'mpadded'].includes(node.tag) && node.children.length === 1
  return (wraps || alone) && node.children.length > 0 ? core(node.children[0]) : node
}

function kindOf(whole: Node): Kind {
  const node = core(whole)
  const { tag, text, children, attributes } = node
  if (tag === 'mspace' || (tag === 'mtext' && !text.trim() && children.length === 0)) return 'space'
  if (tag === 'mrow' && children.at(-1)?.text === APPLY) return 'operator'
  // Such as sin, which KaTeX leaves out of any row of its own
  if (tag === 'mi' && [...text].length > 1) return 'operator'
  if (tag !== 'mo') return 'ordinary'
  if (attributes.lspace === '0.22em') return 'binary'
  if (text === APPLY || (!text && children.length === 0)) return 'nothing'
  if (OPEN.has(text)) return 'open'
  if (CLOSE.has(text)) return 'close'
  if (attributes.fence === 'true') return 'ordinary'
  if (LARGE.has(text) || INTEGRALS.has(text)) return 'operator'
  if (BINARY.has(text)) return 'binary'
  if (RELATION.has(text) || attributes.stretchy === 'true') return 'relation'
  return text === ',' || text === ';' ? 'comma' : 'ordinary'
}

function spaceBetween(before: Kind, after: Kind, level: number): number {
  const either = (kind: Kind) => before === kind || after === kind
  if (either('relation')) return level === 0 ? 0.2 : 0.04
  if (either('binary')) return level === 0 ? 0.14 : 0.03
  if (before === 'comma') return level === 0 ? 0.16 : 0.05
  if (before === 'open' || after === 'close' || after === 'comma') return 0
  if (before === 'operator') return after === 'open' ? 0 : 0.14
  return after === 'operator' ? 0.14 : 0
}

const isBracket = ({ tag, attributes, text }: Node) =>
  tag === 'mo' && text !== '' && (attributes.fence === 'true' || attributes.minsize !== undefined) && FONT.has(text)

function row(nodes: Node[], style: Style): Shape {
  const scale = SCALES[style.level]
  const axis = AXIS * scale
  const shapes = nodes.map((node) => (isBracket(core(node)) ? null : layOut(node, style)))
  const inside = shapes.filter((shape) => shape !== null)
  const reach = Math.max(0, ...inside.flatMap((s) => [s.ascent - axis, s.descent + axis])) + 0.06 * scale

  const parts: { shape: Shape; x: number }[] = []
  let x = 0
  let last: Kind | null = null
  for (const [i, node] of nodes.entries()) {
    let kind = kindOf(node)
    // A minus with nothing before it is a sign
    if (kind === 'binary' && (last === null || ['relation', 'binary', 'operator', 'open', 'comma'].includes(last))) {
      kind = 'ordinary'
    }
    const shape = shapes[i] ?? layOut(node, style, reach)
    if (kind !== 'space' && kind !== 'nothing') {
      if (last !== null) x += spaceBetween(last, kind, style.level) * scale
      last = kind
    }
    parts.push({ shape, x })
    x += shape.width
  }
  return parts.length > 0 ? together(parts, x) : EMPTY
}

// Everything else

const ems = (length: string | undefined) => Number.parseFloat(length ?? '') || 0

/** The widths of the spaces KaTeX uses, in ems. */
const SPACES: Record<string, number> = { '\u2003': 1, '\u2002': 0.5, '\u2005': 0.22, '\u2004': 0.28, '\u2009': 0.17, '\u200a': 0.06, '\u200b': 0 }

/** Lay out a node. A bracket reaches as far from the axis as what is beside it. */
function layOut(node: Node, style: Style, reach = 0): Shape {
  const { tag, attributes, children, text } = node
  const { level } = style
  const scale = SCALES[level]
  const child = (i: number, inner = style) => (children[i] ? layOut(children[i], inner) : EMPTY)
  switch (tag) {
    case 'annotation':
      return EMPTY
    case 'mspace':
      return { ...EMPTY, width: ems(attributes.width) * scale }
    case 'mtext':
    case 'mi':
    case 'mn':
      if (children.length > 0) return row(children, style)
      if (text && !text.trim()) {
        return { ...EMPTY, width: [...text].reduce((sum, char) => sum + (SPACES[char] ?? 0.3), 0) * scale }
      }
      return word(text, style, attributes.mathvariant)
    case 'mo':
      return operator(node, style, reach)
    case 'mstyle': {
      const inner = { ...style }
      if (attributes.scriptlevel) inner.level = Math.min(2, Number(attributes.scriptlevel))
      if (attributes.displaystyle) inner.display = attributes.displaystyle === 'true'
      return row(children, inner)
    }
    case 'mphantom':
      return { ...row(children, style), marks: [] }
    case 'mfrac':
      return fraction(node, style)
    case 'msqrt':
      return root(row(children, style), null, style)
    case 'mroot':
      return root(child(0), child(1, { ...style, level: 2, display: false }), style)
    case 'msub':
      return scripts(node, children[1], undefined, style)
    case 'msup':
      return scripts(node, undefined, children[1], style)
    case 'msubsup':
      return scripts(node, children[1], children[2], style)
    case 'munder':
      return limits(node, children[1], undefined, style)
    case 'mover':
      return attributes.accent === 'true' ? accented(node, style) : limits(node, undefined, children[1], style)
    case 'munderover':
      return limits(node, children[1], children[2], style)
    case 'mtable':
      return table(node, style)
    case 'menclose':
      return enclosed(node, style)
    default:
      return row(children, style)
  }
}

function operator(node: Node, style: Style, reach: number): Shape {
  const { text, children, attributes } = node
  const scale = SCALES[style.level]
  if (children.length > 0) return row(children, style)
  if (!text || text === APPLY) return EMPTY
  if (isBracket(node)) return bracket(text, attributes.minsize ? (ems(attributes.minsize) * scale) / 2 : reach, style)
  const grow = style.display && style.level === 0 ? BIG_OPERATOR : 1
  if (LARGE.has(text)) return centredOnAxis(letter(text, style, grow), AXIS * scale)
  if (INTEGRALS.has(text)) {
    const one = centredOnAxis(letter(text === '∮' ? text : '∫', style, grow), AXIS * scale)
    const count = { '∬': 2, '∭': 3 }[text] ?? 1
    return together(Array.from({ length: count }, (_, i) => ({ shape: one, x: i * one.width * 0.6 })))
  }
  return word(text, style)
}

function fraction({ children, attributes }: Node, style: Style): Shape {
  const inner: Style = style.display ? { ...style, display: false } : { ...style, level: Math.min(2, style.level + 1) }
  const [top, bottom] = children.map((part) => layOut(part, inner))
  const scale = SCALES[style.level]
  const axis = AXIS * scale
  const gap = 0.17 * scale
  const side = 0.09 * scale
  const width = Math.max(top.width, bottom.width) + 0.08 * scale
  const parts = [
    { shape: top, x: side + (width - top.width) / 2, y: axis + gap + top.descent },
    { shape: bottom, x: side + (width - bottom.width) / 2, y: axis - gap - bottom.ascent },
  ]
  // Without its line, it is one number over another in brackets
  if (!attributes.linethickness?.startsWith('0')) {
    const line = lines([[[side, axis - 0.01], [side + width, axis + 0.01]]], scale)
    parts.splice(1, 0, { shape: { ...EMPTY, marks: [line] }, x: 0, y: 0 })
  }
  return together(parts, width + 2 * side)
}

function root(content: Shape, index: Shape | null, { level }: Style): Shape {
  const scale = SCALES[level]
  const top = Math.max(content.ascent, 0.45 * scale) + 0.16 * scale
  const bottom = -content.descent - 0.03 * scale
  const at = (share: number) => bottom + (top - bottom) * share
  const before = index ? Math.max(0, index.width - 0.16 * scale) : 0
  const [start, dip, rise] = [before + 0.05 * scale, before + 0.2 * scale, before + 0.4 * scale]
  const width = rise + content.width + 0.1 * scale
  const sign = lines(
    [[[start, at(0.4)], [start + 0.07 * scale, at(0.46)], [dip, bottom], [rise, top], [width, top + 0.015 * scale]]],
    scale,
  )
  const parts = [
    { shape: { marks: [sign], width, ascent: top + 0.06 * scale, descent: -bottom }, x: 0, y: 0 },
    { shape: content, x: rise + 0.04 * scale, y: 0 },
  ]
  if (index) parts.unshift({ shape: index, x: 0, y: at(0.46) + 0.14 * scale + index.descent })
  return together(parts, width + 0.06 * scale)
}

const smaller = (style: Style): Style => ({ ...style, level: Math.min(2, style.level + 1), display: false })

const isPrime = ({ tag, text, children }: Node): boolean =>
  tag === 'mo' ? /^′+$/.test(text) : tag === 'mrow' && children.length > 0 && children.every(isPrime)

function scripts(node: Node, under: Node | undefined, over: Node | undefined, style: Style): Shape {
  const base = layOut(node.children[0], style)
  const scale = SCALES[style.level]
  const inner = smaller(style)
  const parts = [{ shape: base, x: 0, y: 0 }]
  const low = under && layOut(under, inner)
  let drop = 0
  if (low) {
    drop = Math.max(0.2 * scale, base.descent - 0.05 * scale)
    // Keep a tall index clear of the letter's middle
    drop = Math.max(drop, low.ascent - 0.32 * scale)
    // An integral leans, so its lower end is further left
    const back = INTEGRALS.has(core(node).text) ? base.width * 0.25 : 0
    parts.push({ shape: low, x: base.width - back, y: -drop })
  }
  if (over) {
    // A prime is drawn at its full height already
    const prime = isPrime(over)
    const high = layOut(over, prime ? style : inner)
    let raise = prime ? 0 : Math.max(0.38 * scale, base.ascent - 0.3 * scale, high.descent + 0.28 * scale)
    if (low) raise = Math.max(raise, low.ascent - drop + high.descent + 0.12 * scale)
    parts.push({ shape: high, x: base.width, y: raise })
  }
  return together(parts, Math.max(...parts.map(({ shape, x }) => x + shape.width)) + 0.02 * scale)
}

/** Marks as wide as what they go over or under, drawn up from 0. */
const STRETCHED: Record<string, (width: number, scale: number) => Point[][]> = {
  '‾': (w) => [[[0, 0], [w, 0.015]]],
  '_': (w) => [[[0, 0], [w, 0.015]]],
  '→': (w, s) => [[[0, 0.1 * s], [w, 0.11 * s]], [[w - 0.13 * s, 0.21 * s], [w, 0.11 * s], [w - 0.13 * s, 0]]],
  '←': (w, s) => [[[w, 0.1 * s], [0, 0.11 * s]], [[0.13 * s, 0.21 * s], [0, 0.11 * s], [0.13 * s, 0]]],
  '↔': (w, s) => [
    [[0, 0.1 * s], [w, 0.11 * s]],
    [[0.13 * s, 0.21 * s], [0, 0.1 * s], [0.13 * s, 0]],
    [[w - 0.13 * s, 0.21 * s], [w, 0.11 * s], [w - 0.13 * s, 0]],
  ],
  '⇒': (w, s) => [
    [[0, 0.15 * s], [w - 0.07 * s, 0.16 * s]],
    [[0, 0.05 * s], [w - 0.07 * s, 0.06 * s]],
    [[w - 0.14 * s, 0.24 * s], [w, 0.11 * s], [w - 0.14 * s, -0.03 * s]],
  ],
  '^': (w, s) => [[[0, 0], [w / 2, 0.14 * s], [w, 0]]],
  'ˇ': (w, s) => [[[0, 0.14 * s], [w / 2, 0], [w, 0.14 * s]]],
  '~': (w, s) => [wave(w, s)],
  '⏞': (w, s) => [brace(w, s)],
  '⏟': (w, s) => [brace(w, s).map(([x, y]): Point => [x, 0.2 * s - y])],
}

const wave = (width: number, scale: number): Point[] =>
  Array.from({ length: 17 }, (_, i): Point => [(width * i) / 16, (0.06 + 0.06 * Math.sin((i / 16) * 2 * Math.PI)) * scale])

/** A curly bracket on its side, with its point up. */
function brace(width: number, scale: number): Point[] {
  const bend = Math.min(0.1 * scale, width / 4)
  const quarter = (from: Point, corner: Point, to: Point) =>
    Array.from({ length: 5 }, (_, i): Point => {
      const t = i / 4
      const at = (axis: 0 | 1) => (1 - t) ** 2 * from[axis] + 2 * t * (1 - t) * corner[axis] + t * t * to[axis]
      return [at(0), at(1)]
    })
  const [middle, line, top] = [width / 2, 0.1 * scale, 0.2 * scale]
  return [
    ...quarter([0, 0], [0, line], [bend, line]),
    ...quarter([middle - bend, line], [middle, line], [middle, top]),
    ...quarter([middle, top], [middle, line], [middle + bend, line]),
    ...quarter([width - bend, line], [width, line], [width, 0]),
  ]
}

/** Accents KaTeX writes in other ways. */
const ACCENTS: Record<string, string> = { '\u20d7': '→', '\u02c9': '‾', '\u00af': '‾', '\u203e': '‾', '\u02dc': '~', '\u02c6': '^', '\u0332': '_', '\u23af': '‾' }

/** Small accents, around the middle of the letter. */
const SMALL: Record<string, Point[][]> = {
  '˙': [[[0, 0.06], [0.004, 0.061]]],
  '¨': [[[-0.09, 0.06], [-0.086, 0.061]], [[0.09, 0.06], [0.094, 0.061]]],
  'ˊ': [[[-0.04, 0], [0.07, 0.15]]],
  'ˋ': [[[-0.07, 0.15], [0.04, 0]]],
  '˘': [[[-0.12, 0.13], [-0.07, 0.03], [0, 0], [0.07, 0.03], [0.12, 0.13]]],
  '˚': [Array.from({ length: 13 }, (_, i): Point => [0.06 * Math.sin((i * Math.PI) / 6), 0.07 + 0.06 * Math.cos((i * Math.PI) / 6)])],
}

/** A mark over or under something: as wide as that, or a fixed size. Null if it is not such a mark. */
function markFor({ tag, text, attributes }: Node, width: number, scale: number): Shape | null {
  if (tag !== 'mo') return null
  const name = ACCENTS[text] ?? text
  let strokes: Point[][]
  if (name in SMALL) {
    strokes = SMALL[name].map((stroke) => stroke.map(([x, y]): Point => [width / 2 + x * scale, y * scale]))
  } else if (name in STRETCHED) {
    const inset = 0.03 * scale
    const wanted = attributes.stretchy === 'true' ? width - 2 * inset : Math.min(width - inset, 0.34 * scale)
    const wide = Math.max(wanted, 0.26 * scale)
    strokes = STRETCHED[name](wide, scale).map((stroke) => stroke.map(([x, y]): Point => [x + (width - wide) / 2, y]))
  } else return null
  return { marks: [lines(strokes, scale)], width, ascent: Math.max(...strokes.flat().map(([, y]) => y)), descent: 0 }
}

function accented(node: Node, style: Style): Shape {
  const base = layOut(node.children[0], style)
  const scale = SCALES[style.level]
  const mark = markFor(node.children[1], base.width, scale)
  if (!mark) return limits(node, undefined, node.children[1], style)
  return together([{ shape: base, x: 0 }, { shape: mark, x: 0, y: base.ascent + 0.13 * scale }], base.width)
}

/** Something written above or below: the limits of a sum, or the words on a brace. */
function limits(node: Node, under: Node | undefined, over: Node | undefined, style: Style): Shape {
  const scale = SCALES[style.level]
  const inner = smaller(style)
  const [first] = node.children
  const isLine = first.tag === 'mo' && first.attributes.stretchy === 'true' && first.text in STRETCHED
  const above = over && (isLine ? null : markFor(over, layOut(first, style).width, scale)) || (over && layOut(over, inner))
  const below = under && (isLine ? null : markFor(under, layOut(first, style).width, scale)) || (under && layOut(under, inner))
  let base: Shape
  if (isLine) {
    // An arrow as long as the words on it
    const width = Math.max(0.9 * scale, (above?.width ?? 0) + 0.3 * scale, (below?.width ?? 0) + 0.3 * scale)
    const strokes = STRETCHED[first.text](width, scale)
    const y = (AXIS - 0.1) * scale
    base = { marks: moved({ ...EMPTY, marks: [lines(strokes, scale)] }, 0, y), width, ascent: y + 0.22 * scale, descent: 0 }
  } else base = layOut(first, style)

  const gap = 0.18 * scale
  const width = Math.max(base.width, above?.width ?? 0, below?.width ?? 0)
  const centred = (shape: Shape, y: number) => ({ shape, x: (width - shape.width) / 2, y })
  return together([
    centred(base, 0),
    ...(below ? [centred(below, -base.descent - gap - below.ascent)] : []),
    ...(above ? [centred(above, base.ascent + gap + above.descent)] : []),
  ], width)
}

function table({ children, attributes }: Node, style: Style): Shape {
  const scale = SCALES[style.level]
  const inner = { ...style, display: false }
  const rows = children.map((line) => line.children.filter(({ tag }) => tag === 'mtd').map((cell) => row(cell.children, inner)))
  const columns = Math.max(0, ...rows.map((cells) => cells.length))
  if (columns === 0) return EMPTY
  const listed = (name: string, i: number) => {
    const values = attributes[name]?.split(' ') ?? []
    return values[Math.min(i, values.length - 1)]
  }
  const widths = Array.from({ length: columns }, (_, i) => Math.max(...rows.map((cells) => cells[i]?.width ?? 0)))
  const gaps = widths.slice(1).map((_, i) => {
    const gap = Math.max(0.02, ems(listed('columnspacing', i) ?? '1em') * 0.6) * scale
    return listed('columnlines', i) === 'solid' ? Math.max(gap, 0.4 * scale) : gap
  })
  const starts = widths.map((_, i) => widths.slice(0, i).reduce((sum, w, j) => sum + w + gaps[j], 0))
  const width = starts[columns - 1] + widths[columns - 1]

  const between = 0.26 * scale
  let y = 0
  const parts: { shape: Shape; x: number; y: number }[] = []
  const rules: Point[][] = []
  for (const [r, cells] of rows.entries()) {
    const ascent = Math.max(0.5 * scale, ...cells.map((cell) => cell.ascent))
    const descent = Math.max(0, ...cells.map((cell) => cell.descent))
    if (r > 0 && listed('rowlines', r - 1) === 'solid') {
      y -= 0.05 * scale
      rules.push([[0, y + between / 2], [width, y + between / 2 + 0.01]])
      y -= 0.05 * scale
    }
    y -= ascent
    for (const [i, cell] of cells.entries()) {
      const spare = widths[i] - cell.width
      const share = { left: 0, right: 1 }[listed('columnalign', i) ?? 'center'] ?? 0.5
      parts.push({ shape: cell, x: starts[i] + spare * share, y })
    }
    y -= descent + between
  }
  const height = -y - between
  for (const [i, gap] of gaps.entries()) {
    const x = starts[i + 1] - gap / 2
    if (listed('columnlines', i) === 'solid') rules.push([[x, 0], [x, -height]])
  }
  const up = height / 2 + AXIS * scale
  if (rules.length > 0) parts.push({ shape: { ...EMPTY, marks: [lines(rules, scale)] }, x: 0, y: 0 })
  return {
    marks: moved(together(parts), 0, up),
    width,
    ascent: up,
    descent: height - up,
  }
}

function enclosed({ children, attributes }: Node, style: Style): Shape {
  const scale = SCALES[style.level]
  const content = row(children, style)
  const notation = attributes.notation?.split(' ') ?? []
  const strike = 0.1 * scale
  const pad = notation.includes('box') ? 0.16 * scale : notation.some((name) => name.endsWith('strike')) ? strike : 0
  const [width, top, bottom] = [content.width + 2 * pad, content.ascent + pad, -content.descent - pad]
  const middle = (content.ascent - content.descent) / 2
  const drawn: Record<string, Point[]> = {
    box: [[0, top], [0, bottom], [width, bottom], [width, top], [0, top]],
    updiagonalstrike: [[0, bottom + strike / 2], [width, top - strike / 2]],
    downdiagonalstrike: [[0, top - strike / 2], [width, bottom + strike / 2]],
    horizontalstrike: [[0, middle], [width, middle + 0.01]],
    left: [[0, top], [0, bottom]],
    right: [[width, top], [width, bottom]],
    top: [[0, top + 0.08], [width, top + 0.08]],
    bottom: [[0, bottom - 0.08], [width, bottom - 0.08]],
  }
  const strokes = notation.flatMap((name) => (name in drawn ? [drawn[name]] : []))
  return together([
    { shape: content, x: pad },
    { shape: { marks: [lines(strokes, scale)], width, ascent: top, descent: -bottom }, x: 0 },
  ])
}
